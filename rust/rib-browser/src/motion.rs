use std::cell::{Cell, RefCell};
use std::rc::Rc;

use js_sys::{Array, Function, Object, Reflect};
use rib_state::motion::{Easing, Preset, milliseconds};
use wasm_bindgen::{JsCast, JsValue};
use wasm_bindgen_futures::{JsFuture, spawn_local};
use web_sys::{Animation, AnimationPlayState, Element};

const ENTER_DURATION: u16 = 180;
const EXIT_DURATION: u16 = 120;

#[derive(Clone, Copy)]
pub(crate) enum Direction {
    Enter,
    Exit,
}

struct Options {
    preset: Preset,
    duration: u16,
    delay: u16,
    easing: Easing,
}

impl Options {
    fn read(element: &Element, direction: Direction) -> Option<Self> {
        let (preset_attr, default_duration, default_easing) = match direction {
            Direction::Enter => ("data-rib-motion-enter", ENTER_DURATION, Easing::Enter),
            Direction::Exit => ("data-rib-motion-exit", EXIT_DURATION, Easing::Exit),
        };
        let preset = Preset::parse(&element.get_attribute(preset_attr)?)?;
        let timing = |attribute| {
            element
                .get_attribute(attribute)
                .as_deref()
                .and_then(milliseconds)
        };
        let duration = timing("data-rib-motion-duration");
        let delay = timing("data-rib-motion-delay");
        let (duration, delay) = match direction {
            Direction::Enter => (duration, delay),
            Direction::Exit => (
                timing("data-rib-motion-exit-duration").or(duration),
                timing("data-rib-motion-exit-delay").or(delay),
            ),
        };
        let duration = duration.unwrap_or(default_duration);
        if preset == Preset::None || duration == 0 {
            return None;
        }
        let easing = element
            .get_attribute("data-rib-motion-easing")
            .as_deref()
            .and_then(Easing::parse)
            .unwrap_or(default_easing);
        Some(Self {
            preset,
            duration,
            delay: delay.unwrap_or(0),
            easing,
        })
    }
}

fn property(object: &Object, key: &str, value: impl Into<JsValue>) {
    let _ = Reflect::set(object, &key.into(), &value.into());
}

pub(crate) fn play(
    element: &Element,
    direction: Direction,
    previous: Option<Animation>,
) -> Option<Animation> {
    let Some(window) = web_sys::window() else {
        if let Some(previous) = previous {
            previous.cancel();
        }
        return None;
    };
    let options = Options::read(element, direction).filter(|_| {
        window
            .match_media("(prefers-reduced-motion: reduce)")
            .ok()
            .flatten()
            .is_none_or(|query| !query.matches())
    });
    let interrupt = options.is_some()
        && previous.as_ref().is_some_and(|animation| {
            matches!(
                animation.play_state(),
                AnimationPlayState::Running | AnimationPlayState::Paused
            )
        });
    let snapshot = Object::new();
    if interrupt {
        if let Ok(Some(style)) = window.get_computed_style(element) {
            // Read each value before cancel, as a computed-style object is live.
            for (css, key) in [
                ("opacity", "opacity"),
                ("translate", "translate"),
                ("scale", "scale"),
                ("clip-path", "clipPath"),
            ] {
                if let Ok(value) = style.get_property_value(css) {
                    property(&snapshot, key, value);
                }
            }
        }
    }
    if let Some(previous) = previous {
        previous.cancel();
    }
    let options = options?;
    let hidden = Object::new();
    match options.preset {
        Preset::None => return None,
        Preset::Fade => property(&hidden, "opacity", 0.48),
        Preset::SlideUp => property(&hidden, "translate", "0 10px"),
        Preset::SlideDown => property(&hidden, "translate", "0 -10px"),
        Preset::Scale => property(&hidden, "scale", 0.96),
        Preset::Reveal => property(&hidden, "clipPath", "inset(0 0 100% 0)"),
    }
    if matches!(
        options.preset,
        Preset::SlideUp | Preset::SlideDown | Preset::Scale
    ) {
        property(&hidden, "opacity", 0.64);
    }
    let shown = Object::new();
    // Use an interpolable inset as the visible endpoint and return to computed styles after playback.
    if options.preset == Preset::Reveal {
        property(&shown, "clipPath", "inset(0 0 0 0)");
    }
    let (start, end) = match direction {
        Direction::Enter => (hidden, shown),
        Direction::Exit => (shown, hidden),
    };
    let keyframes = Array::new();
    keyframes.push(if interrupt { &snapshot } else { &start });
    keyframes.push(&end);
    let settings = Object::new();
    property(&settings, "duration", u32::from(options.duration));
    property(&settings, "delay", u32::from(options.delay));
    property(&settings, "easing", options.easing.css());
    property(
        &settings,
        "fill",
        match direction {
            Direction::Enter => "backwards",
            Direction::Exit => "both",
        },
    );
    // The feature check also handles browsers that can render the page but lack Web Animations.
    let animate: Function = Reflect::get(element, &"animate".into())
        .ok()?
        .dyn_into()
        .ok()?;
    animate
        .call2(element, &keyframes, &settings)
        .ok()?
        .dyn_into()
        .ok()
}

pub(crate) struct Visibility {
    element: Element,
    running: RefCell<Option<Animation>>,
    generation: Cell<u64>,
}

impl Visibility {
    pub(crate) fn new(element: Element) -> Rc<Self> {
        Rc::new(Self {
            element,
            running: RefCell::new(None),
            generation: Cell::new(0),
        })
    }

    pub(crate) fn change(self: &Rc<Self>, visible: bool) {
        let generation = self.generation.get().wrapping_add(1);
        self.generation.set(generation);
        let direction = if visible {
            let _ = self.element.remove_attribute("hidden");
            let _ = self.element.remove_attribute("inert");
            Direction::Enter
        } else {
            let _ = self.element.set_attribute("inert", "");
            Direction::Exit
        };
        let previous = self.running.take();
        let animation = play(&self.element, direction, previous);
        let finished = if visible {
            None
        } else {
            animation
                .as_ref()
                .and_then(|animation| animation.finished().ok())
                .map(JsFuture::from)
        };
        self.running.replace(animation);
        if visible {
            return;
        }
        let Some(finished) = finished else {
            self.hide();
            return;
        };
        let view = Rc::downgrade(self);
        spawn_local(async move {
            let _ = finished.await;
            if let Some(view) = view
                .upgrade()
                .filter(|view| view.generation.get() == generation)
            {
                view.hide();
            }
        });
    }

    fn hide(&self) {
        let _ = self.element.set_attribute("hidden", "");
        let _ = self.element.remove_attribute("inert");
        if let Some(animation) = self.running.take() {
            animation.cancel();
        }
    }
}

impl Drop for Visibility {
    fn drop(&mut self) {
        if let Some(animation) = self.running.get_mut().take() {
            animation.cancel();
        }
    }
}
