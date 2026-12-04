use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, HashMap};
use std::rc::Rc;

use wasm_bindgen::{JsCast, JsValue, closure::Closure};
use wasm_bindgen_futures::{JsFuture, spawn_local};
use web_sys::{
    AbortController, Animation, Document, DomParser, Element, Event, HtmlAnchorElement,
    HtmlElement, MouseEvent, RequestInit, Response, ScrollRestoration, SupportedType, Url, Window,
};

use crate::browser::{Island, elements, mount};
use crate::motion::{Direction, play};

const OUTLET: &str = "[data-rib-outlet]";
const NAV_LINKS: &str = "[data-rib-nav] a[data-rib-link]";

#[derive(Clone, Copy)]
enum Mode {
    Push,
    Pop,
}

struct Navigation {
    window: Window,
    document: Document,
    islands: Rc<RefCell<Vec<Island>>>,
    base: String,
    origin: String,
    rendered: RefCell<Url>,
    revision: Cell<u64>,
    pending: RefCell<Option<AbortController>>,
    animation: RefCell<Option<Animation>>,
    scroll: RefCell<HashMap<String, (f64, f64)>>,
}

pub(crate) fn install(
    document: &Document,
    islands: Rc<RefCell<Vec<Island>>>,
) -> Result<(), JsValue> {
    let Some(script) = document.query_selector("script[data-rib-navigation]")? else {
        return Ok(());
    };
    if document.query_selector(OUTLET)?.is_none() {
        return Ok(());
    }
    let window = web_sys::window().ok_or("Missing browser window")?;
    let rendered = Url::new(&window.location().href()?)?;
    let navigation = Rc::new(Navigation {
        window,
        document: document.clone(),
        islands,
        base: script
            .get_attribute("data-rib-navigation")
            .unwrap_or_default(),
        origin: rendered.origin(),
        rendered: RefCell::new(rendered),
        revision: Cell::new(0),
        pending: RefCell::new(None),
        animation: RefCell::new(None),
        scroll: RefCell::new(HashMap::new()),
    });
    let clicks = Rc::clone(&navigation);
    let on_click = Closure::<dyn FnMut(MouseEvent)>::new(move |event: MouseEvent| {
        if event.default_prevented()
            || event.button() != 0
            || event.ctrl_key()
            || event.meta_key()
            || event.shift_key()
            || event.alt_key()
        {
            return;
        }
        let Some(target) = event
            .target()
            .and_then(|target| target.dyn_into::<Element>().ok())
        else {
            return;
        };
        let Some(anchor) = target
            .closest("a[data-rib-link]")
            .ok()
            .flatten()
            .and_then(|anchor| anchor.dyn_into::<HtmlAnchorElement>().ok())
        else {
            return;
        };
        if anchor.has_attribute("download") || anchor.has_attribute("target") {
            return;
        }
        let Ok(next) = Url::new(&anchor.href()) else {
            return;
        };
        if !clicks.accepts(&next) || same_document(&clicks.rendered.borrow(), &next) {
            return;
        }
        event.prevent_default();
        clicks.open(next, Mode::Push);
    });
    document.add_event_listener_with_callback("click", on_click.as_ref().unchecked_ref())?;
    on_click.forget();

    let pops = Rc::clone(&navigation);
    let on_pop = Closure::<dyn FnMut(Event)>::new(move |_: Event| {
        if let Ok(next) = pops
            .window
            .location()
            .href()
            .and_then(|href| Url::new(&href))
        {
            pops.open(next, Mode::Pop);
        }
    });
    navigation
        .window
        .add_event_listener_with_callback("popstate", on_pop.as_ref().unchecked_ref())?;
    on_pop.forget();
    let _ = navigation
        .window
        .history()
        .and_then(|history| history.set_scroll_restoration(ScrollRestoration::Manual));
    Ok(())
}

impl Navigation {
    fn accepts(&self, url: &Url) -> bool {
        url.origin() == self.origin
            && (self.base.is_empty()
                || url.pathname() == self.base
                || url
                    .pathname()
                    .strip_prefix(&self.base)
                    .is_some_and(|rest| rest.starts_with('/')))
    }

    fn open(self: &Rc<Self>, next: Url, mode: Mode) {
        let revision = self.revision.get().wrapping_add(1);
        self.revision.set(revision);
        if let Some(controller) = self.pending.take() {
            controller.abort();
        }
        if !self.accepts(&next) {
            self.fallback(&next, mode);
            return;
        }
        let controller = match AbortController::new() {
            Ok(controller) => controller,
            Err(_) => {
                self.fallback(&next, mode);
                return;
            }
        };
        let x = self.window.scroll_x().unwrap_or(0.0);
        let y = self.window.scroll_y().unwrap_or(0.0);
        self.scroll
            .borrow_mut()
            .insert(self.rendered.borrow().href(), (x, y));
        if same_document(&self.rendered.borrow(), &next) {
            self.restore_scroll(&next, mode);
            *self.rendered.borrow_mut() = next;
            return;
        }
        *self.pending.borrow_mut() = Some(controller.clone());
        let state = Rc::clone(self);
        spawn_local(async move {
            let result = state.load(&next, &controller).await;
            if state.revision.get() != revision {
                return;
            }
            state.pending.take();
            if result
                .and_then(|(document, resolved)| state.commit(document, resolved, mode))
                .is_err()
            {
                state.fallback(&next, mode);
            }
        });
    }

    async fn load(
        &self,
        next: &Url,
        controller: &AbortController,
    ) -> Result<(Document, Url), JsValue> {
        let request = RequestInit::new();
        request.set_signal(Some(&controller.signal()));
        let response = JsFuture::from(self.window.fetch_with_str_and_init(&next.href(), &request))
            .await?
            .dyn_into::<Response>()?;
        if (!response.ok() && response.status() != 404)
            || !response
                .headers()
                .get("content-type")?
                .is_some_and(|value| value.starts_with("text/html"))
        {
            return Err("Navigation needs an HTML response".into());
        }
        let resolved = Url::new(&response.url())?;
        if !self.accepts(&resolved) {
            return Err("Navigation changed origin or application".into());
        }
        resolved.set_hash(&next.hash());
        let html = JsFuture::from(response.text()?)
            .await?
            .as_string()
            .ok_or("Expected HTML text")?;
        let document = DomParser::new()?.parse_from_string(&html, SupportedType::TextHtml)?;
        Ok((document, resolved))
    }

    fn commit(&self, incoming: Document, next: Url, mode: Mode) -> Result<(), JsValue> {
        let current = self
            .document
            .query_selector(OUTLET)?
            .ok_or("Missing current outlet")?;
        let target = incoming
            .query_selector(OUTLET)?
            .ok_or("Missing destination outlet")?;
        let parent = current.parent_node().ok_or("Detached outlet")?;
        let mut nav = BTreeMap::new();
        for link in elements(incoming.query_selector_all(NAV_LINKS)?) {
            if let Some(href) = link.get_attribute("href") {
                nav.insert(href, link.get_attribute("aria-current"));
            }
        }
        if matches!(mode, Mode::Push) {
            self.window
                .history()?
                .push_state_with_url(&JsValue::NULL, "", Some(&next.href()))?;
        }
        target.set_attribute("data-rib-arrived", "")?;
        parent.replace_child(&target, &current)?;
        self.document.set_title(&incoming.title());
        if let (Some(current), Some(next)) = (
            self.document.query_selector("meta[name='description']")?,
            incoming.query_selector("meta[name='description']")?,
        ) {
            if let Some(content) = next.get_attribute("content") {
                current.set_attribute("content", &content)?;
            }
        }
        for link in elements(self.document.query_selector_all(NAV_LINKS)?) {
            if let Some(href) = link.get_attribute("href") {
                if let Some(Some(value)) = nav.get(&href) {
                    link.set_attribute("aria-current", value)?;
                } else {
                    link.remove_attribute("aria-current")?;
                }
            }
        }
        mount(&self.document, &mut self.islands.borrow_mut())?;
        if let Some(focus) = target.dyn_ref::<HtmlElement>() {
            let _ = focus.focus();
        }
        self.restore_scroll(&next, mode);
        if let Some(previous) = self.animation.take() {
            previous.cancel();
        }
        self.animation
            .replace(play(&target, Direction::Enter, None));
        *self.rendered.borrow_mut() = next;
        Ok(())
    }

    fn restore_scroll(&self, url: &Url, mode: Mode) {
        if matches!(mode, Mode::Pop) {
            if let Some(&(x, y)) = self.scroll.borrow().get(&url.href()) {
                self.window.scroll_to_with_x_and_y(x, y);
                return;
            }
        }
        let hash = url.hash();
        if let Some(element) = hash
            .strip_prefix('#')
            .and_then(|name| self.document.get_element_by_id(name))
        {
            element.scroll_into_view();
        } else {
            self.window.scroll_to_with_x_and_y(0.0, 0.0);
        }
    }

    fn fallback(&self, url: &Url, mode: Mode) {
        let location = self.window.location();
        match mode {
            Mode::Push => {
                let _ = location.assign(&url.href());
            }
            Mode::Pop => {
                let _ = location.reload();
            }
        }
    }
}

fn same_document(first: &Url, second: &Url) -> bool {
    first.pathname() == second.pathname() && first.search() == second.search()
}
