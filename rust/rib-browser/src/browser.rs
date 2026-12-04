use std::cell::RefCell;
use std::rc::Rc;

use rib_state::{MAX_VARIABLES, Plan, Target};
use wasm_bindgen::{JsCast, JsValue, closure::Closure, prelude::wasm_bindgen};
use web_sys::{Document, Element, Event};

#[cfg(feature = "motion")]
use crate::motion::Visibility;

const ISLAND: &str = "data-rib-island";
const CLICK: &str = "data-rib-click";

struct View {
    node: Element,
    #[cfg(feature = "motion")]
    visibility: Option<Rc<Visibility>>,
}

impl View {
    fn set_visible(&self, visible: bool) {
        #[cfg(feature = "motion")]
        if let Some(visibility) = &self.visibility {
            visibility.change(visible);
            return;
        }
        let _ = self.node.toggle_attribute_with_force("hidden", !visible);
    }
}

pub(crate) struct Island {
    root: Element,
    plan: Plan,
    state: Vec<i32>,
    views: Vec<Vec<View>>,
    previous: Vec<Option<i32>>,
}

impl Island {
    fn mount(root: Element) -> Option<Self> {
        let plan = Plan::decode(&root.get_attribute(ISLAND)?)?;
        if plan.initial.is_empty() || plan.initial.len() > MAX_VARIABLES {
            return None;
        }
        let mut instance = Self {
            root,
            state: plan.initial.clone(),
            views: (0..plan.bindings.len()).map(|_| Vec::new()).collect(),
            previous: vec![None; plan.bindings.len()],
            plan,
        };
        instance.collect(&instance.root.clone());
        for node in elements(
            instance
                .root
                .query_selector_all("[data-rib-text],[data-rib-disabled],[data-rib-visible],[data-rib-expanded],[data-rib-click]")
                .ok()?,
        ) {
            if owning_island(&node).is_some_and(|owner| instance.root.is_same_node(Some(&owner))) {
                instance.collect(&node);
            }
        }
        instance.refresh(u32::MAX, true);
        Some(instance)
    }

    fn collect(&mut self, node: &Element) {
        for target in [
            Target::Text,
            Target::Disabled,
            Target::Visible,
            Target::Expanded,
        ] {
            if let Some(index) = index(node, target.marker()) {
                if self
                    .plan
                    .bindings
                    .get(index)
                    .is_some_and(|binding| binding.0 == target)
                {
                    self.views[index].push(View {
                        node: node.clone(),
                        #[cfg(feature = "motion")]
                        visibility: (target == Target::Visible)
                            .then(|| Visibility::new(node.clone())),
                    });
                }
            }
        }
        let is_action = index(node, CLICK).is_some_and(|id| self.plan.actions.get(id).is_some());
        if is_action && !node.has_attribute(Target::Disabled.marker()) {
            let _ = node.remove_attribute("disabled");
        }
    }

    fn click(&mut self, id: usize) {
        let Some(action) = self.plan.actions.get(id) else {
            return;
        };
        let dirty = action.apply(&mut self.state);
        if dirty != 0 {
            self.refresh(dirty, false);
        }
    }

    fn refresh(&mut self, dirty: u32, initial: bool) {
        for (index, binding) in self.plan.bindings.iter().enumerate() {
            if !initial && binding.1.dependencies() & dirty == 0 {
                continue;
            }
            let Some(value) = binding.1.evaluate(&self.state) else {
                continue;
            };
            let value = if binding.0 == Target::Text {
                value
            } else {
                i32::from(value != 0)
            };
            if self.previous[index] == Some(value) {
                continue;
            }
            self.previous[index] = Some(value);
            match binding.0 {
                Target::Text if !initial => {
                    let text = value.to_string();
                    for view in &self.views[index] {
                        view.node.set_text_content(Some(&text));
                    }
                }
                Target::Text => (),
                Target::Disabled => {
                    for view in &self.views[index] {
                        let _ = view
                            .node
                            .toggle_attribute_with_force("disabled", value != 0);
                    }
                }
                Target::Visible if !initial => {
                    for view in &self.views[index] {
                        view.set_visible(value != 0);
                    }
                }
                Target::Expanded if !initial => {
                    let expanded = if value != 0 { "true" } else { "false" };
                    for view in &self.views[index] {
                        let _ = view.node.set_attribute("aria-expanded", expanded);
                    }
                }
                Target::Visible | Target::Expanded => (),
            }
        }
    }
}

fn index(node: &Element, name: &str) -> Option<usize> {
    node.get_attribute(name)?.parse().ok()
}

fn owning_island(node: &Element) -> Option<Element> {
    node.closest("[data-rib-island]").ok().flatten()
}

pub(crate) fn elements(nodes: web_sys::NodeList) -> impl Iterator<Item = Element> {
    (0..nodes.length()).filter_map(move |index| nodes.item(index)?.dyn_into::<Element>().ok())
}

pub(crate) fn mount(document: &Document, previous: &mut Vec<Island>) -> Result<(), JsValue> {
    let roots = document.query_selector_all("[data-rib-island]")?;
    *previous = elements(roots)
        .filter_map(|root| {
            if let Some(index) = previous
                .iter()
                .position(|island| island.root.is_same_node(Some(&root)))
            {
                Some(previous.swap_remove(index))
            } else {
                Island::mount(root)
            }
        })
        .collect();
    Ok(())
}

#[wasm_bindgen(start)]
pub fn start() -> Result<(), JsValue> {
    let document = web_sys::window()
        .and_then(|window| window.document())
        .ok_or("Missing browser document")?;
    let islands = Rc::new(RefCell::new(Vec::new()));
    mount(&document, &mut islands.borrow_mut())?;
    #[cfg(feature = "navigation")]
    crate::navigation::install(&document, Rc::clone(&islands))?;
    let click = Closure::<dyn FnMut(Event)>::new(move |event: Event| {
        if event.default_prevented() {
            return;
        }
        let Some(target) = event
            .target()
            .and_then(|value| value.dyn_into::<Element>().ok())
        else {
            return;
        };
        let Some(button) = target.closest("[data-rib-click]").ok().flatten() else {
            return;
        };
        if button.has_attribute("disabled") {
            return;
        }
        let Some(id) = index(&button, CLICK) else {
            return;
        };
        let Some(owner) = owning_island(&button) else {
            return;
        };
        let mut islands = islands.borrow_mut();
        let Some(island) = islands
            .iter_mut()
            .find(|island| island.root.is_same_node(Some(&owner)))
        else {
            return;
        };
        event.prevent_default();
        island.click(id);
    });
    document.add_event_listener_with_callback("click", click.as_ref().unchecked_ref())?;
    click.forget();
    Ok(())
}
