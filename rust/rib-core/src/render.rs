//! Compile native `.rib` templates into HTML output instructions. Static runs
//! are merged at compile time; a request evaluates only the dynamic operations.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write;

use rib_state::motion::{Easing, Preset, milliseconds};
use rib_state::{Binding, Plan, Target, compile as compile_binding, compile_action};
use serde_json::{Map, Value};

use crate::css::scope_css;
use crate::parse::{
    AData, Arena, Attr, AttrPart, AttrValue, RibHatasi, parse_template_arena, split_source, u16s,
};

const VOID: &[&str] = &[
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source",
    "track", "wbr",
];
const URL_ATTRS: &[&str] = &["href", "src", "action", "formaction", "poster"];
const BOOLEAN_ATTRS: &[&str] = &[
    "checked",
    "disabled",
    "hidden",
    "multiple",
    "open",
    "readonly",
    "required",
    "selected",
    "autofocus",
    "inert",
];

pub type Components = BTreeMap<String, Template>;

#[derive(Debug)]
pub struct Template {
    ops: Vec<Op>,
    pub css: String,
    pub references: BTreeSet<String>,
    pub needs_browser: bool,
    pub needs_motion: bool,
}

#[derive(Debug)]
enum Op {
    Static(String),
    IslandMarker(String),
    Expr(Expr),
    Attribute(Attribute),
    If(Vec<(Expr, Vec<Op>)>, Vec<Op>),
    Each {
        list: Expr,
        item: String,
        index: Option<String>,
        body: Vec<Op>,
        empty: Vec<Op>,
    },
    Component {
        name: String,
        attrs: Vec<Attribute>,
        children: Vec<Op>,
    },
    Slot(Vec<Op>),
}

#[derive(Debug)]
enum Expr {
    Path(Vec<String>),
    Literal(Value),
    Not(Box<Expr>),
}

#[derive(Debug)]
struct Attribute {
    name: String,
    parts: Option<Vec<Part>>,
    url: bool,
}

#[derive(Debug)]
enum Part {
    Text(String),
    Expr(Expr),
}

struct Compiler<'a> {
    name: &'a str,
    source: &'a [u16],
    tree: &'a Arena,
    scope: &'a str,
    references: BTreeSet<String>,
    island: Option<Island>,
    needs_browser: bool,
    needs_motion: bool,
}

#[derive(Default)]
struct Island {
    names: Vec<String>,
    plan: Plan,
}

impl Template {
    pub fn compile(name: &str, source: &str) -> Result<Self, String> {
        let split = split_source(source);
        if !split.script.trim().is_empty() || !split.server_script.trim().is_empty() {
            return Err(format!(
                "{name}: JavaScript script blocks require the legacy compiler. Pass native server data to the template instead."
            ));
        }
        let tree =
            parse_template_arena(&split.template, Some(name)).map_err(|error| error.message())?;
        let scope = if split.style.trim().is_empty() {
            String::new()
        } else {
            let hash = name.bytes().fold(2_166_136_261_u32, |h, b| {
                (h ^ u32::from(b)).wrapping_mul(16_777_619)
            });
            format!("rib-{hash:08x}")
        };
        let mut compiler = Compiler {
            name,
            source: &u16s(source),
            tree: &tree,
            scope: &scope,
            references: BTreeSet::new(),
            island: None,
            needs_browser: false,
            needs_motion: false,
        };
        let ops = compiler.children(0)?;
        let css = if scope.is_empty() {
            String::new()
        } else {
            scope_css(&split.style, &scope)
        };
        Ok(Self {
            ops,
            css,
            references: compiler.references,
            needs_browser: compiler.needs_browser,
            needs_motion: compiler.needs_motion,
        })
    }

    pub fn render(
        &self,
        data: &Value,
        components: &Components,
        base: &str,
        slot: Option<&str>,
        output: &mut String,
    ) {
        self.render_tracked(data, components, base, slot, output);
    }

    /// Render the template and report whether any interactive island was emitted.
    pub fn render_tracked(
        &self,
        data: &Value,
        components: &Components,
        base: &str,
        slot: Option<&str>,
        output: &mut String,
    ) -> bool {
        let context = Context {
            root: data,
            local: None,
        };
        let mut has_islands = false;
        render_ops(
            &self.ops,
            &context,
            components,
            base,
            slot,
            output,
            &mut has_islands,
        );
        has_islands
    }
}

impl Compiler<'_> {
    fn error(&self, at: usize, message: &str) -> String {
        RibHatasi::new(message, Some(self.source), Some(at), Some(self.name)).message()
    }

    fn expression(&self, source: &str, at: usize) -> Result<Expr, String> {
        let source = source.trim();
        if let Some(inner) = source.strip_prefix('!') {
            if inner.starts_with('!') {
                return Err(self.error(at, "use a single ! before an expression"));
            }
            return Ok(Expr::Not(Box::new(self.expression(inner, at)?)));
        }
        if let Ok(value) = serde_json::from_str::<Value>(source) {
            if !value.is_array() && !value.is_object() {
                return Ok(Expr::Literal(value));
            }
        }
        let mut path = source.split('.');
        if let Some(first) = path.next().filter(|value| is_identifier(value)) {
            let fields = path.collect::<Vec<_>>();
            if fields.iter().all(|value| {
                is_identifier(value)
                    || (!value.is_empty() && value.bytes().all(|b| b.is_ascii_digit()))
            }) {
                return Ok(Expr::Path(
                    std::iter::once(first)
                        .chain(fields)
                        .map(str::to_owned)
                        .collect(),
                ));
            }
        }
        Err(self.error(
            at,
            "expected a data path, scalar JSON literal, or negated expression",
        ))
    }

    fn attributes(&self, attrs: &[Attr], at: usize) -> Result<Vec<Attribute>, String> {
        attrs
            .iter()
            .map(|attr| {
                if attr.name.contains(':') || attr.name.to_ascii_lowercase().starts_with("on") {
                    return Err(self.error(at, "client directives require a client compiler"));
                }
                let parts = match &attr.value {
                    AttrValue::Bool => None,
                    AttrValue::Parts(parts) => Some(
                        parts
                            .iter()
                            .map(|part| match part {
                                AttrPart::S(value) => Ok(Part::Text(value.clone())),
                                AttrPart::E { e, at } => self.expression(e, *at).map(Part::Expr),
                            })
                            .collect::<Result<Vec<_>, _>>()?,
                    ),
                };
                let url = URL_ATTRS
                    .iter()
                    .any(|name| attr.name.eq_ignore_ascii_case(name));
                Ok(Attribute {
                    name: attr.name.clone(),
                    parts,
                    url,
                })
            })
            .collect()
    }

    fn children(&mut self, parent: usize) -> Result<Vec<Op>, String> {
        let mut ops = Vec::new();
        for &id in &self.tree.nodes[parent].children {
            self.node(id, &mut ops)?;
        }
        Ok(ops)
    }

    fn node(&mut self, id: usize, ops: &mut Vec<Op>) -> Result<(), String> {
        match &self.tree.nodes[id].data {
            AData::Text { data, .. } => {
                let mut text = String::new();
                escape(data, &mut text);
                push_static(ops, &text);
            }
            AData::Expr { expr, at } => ops.push(Op::Expr(self.expression(expr, *at)?)),
            AData::Element { name, attrs, at } => {
                self.element(id, name, attrs, *at, ops)?;
            }
            AData::Component { name, attrs, at } => {
                self.references.insert(name.clone());
                ops.push(Op::Component {
                    name: name.clone(),
                    attrs: self.attributes(attrs, *at)?,
                    children: self.children(id)?,
                });
            }
            AData::Slot { attrs, at, .. } => {
                if attrs.iter().any(|attr| attr.name == "name" && !matches!(&attr.value, AttrValue::Parts(parts) if matches!(&parts[..], [AttrPart::S(name)] if name == "default"))) {
                    return Err(self.error(*at, "use the default slot for native components"));
                }
                ops.push(Op::Slot(self.children(id)?));
            }
            AData::If {
                branches,
                else_branch,
                at,
            } => {
                let conditions = branches
                    .iter()
                    .map(|&id| {
                        let AData::Branch {
                            cond: Some(test),
                            at: offset,
                            ..
                        } = &self.tree.nodes[id].data
                        else {
                            return Err(self.error(*at, "missing if condition"));
                        };
                        Ok((
                            self.expression(test, offset.unwrap_or(*at))?,
                            self.children(id)?,
                        ))
                    })
                    .collect::<Result<Vec<_>, String>>()?;
                let otherwise = else_branch
                    .map(|id| self.children(id))
                    .transpose()?
                    .unwrap_or_default();
                ops.push(Op::If(conditions, otherwise));
            }
            AData::Each {
                expr,
                pattern,
                index,
                at,
                body,
                else_branch,
                ..
            } => {
                if !is_identifier(pattern) {
                    return Err(self.error(*at, "use one variable name for the loop item"));
                }
                let empty = else_branch
                    .map(|id| self.children(id))
                    .transpose()?
                    .unwrap_or_default();
                ops.push(Op::Each {
                    list: self.expression(expr, *at)?,
                    item: pattern.clone(),
                    index: index.clone(),
                    body: self.children(*body)?,
                    empty,
                });
            }
            AData::Html { at, .. } | AData::Const { at, .. } | AData::Await { at, .. } => {
                return Err(self.error(
                    *at,
                    "use escaped values and pass resolved native data to the renderer",
                ));
            }
            AData::Fragment | AData::Branch { .. } => {
                unreachable!("render branches through their owning block")
            }
        }
        Ok(())
    }

    fn element(
        &mut self,
        id: usize,
        name: &str,
        source_attrs: &[Attr],
        at: usize,
        output: &mut Vec<Op>,
    ) -> Result<(), String> {
        if name.eq_ignore_ascii_case("script") {
            return Err(self.error(at, "use compiled browser directives in this renderer"));
        }
        let tag = name.to_ascii_lowercase();
        let void = VOID.contains(&tag.as_str());
        let declarations = source_attrs
            .iter()
            .filter(|attr| attr.name.starts_with("state:"));
        let mut island = Island::default();
        for attr in declarations {
            let name = &attr.name["state:".len()..];
            if !is_identifier(name) || island.names.iter().any(|previous| previous == name) {
                return Err(self.error(at, "state names must be unique identifiers"));
            }
            let (value, offset) = self.directive(attr, at)?;
            let number = value
                .trim()
                .parse::<i32>()
                .map_err(|_| self.error(offset, "state must start with a signed 32-bit integer"))?;
            island.names.push(name.into());
            island.plan.initial.push(number);
        }
        let opens_island = !island.names.is_empty();
        if opens_island {
            if void || self.island.is_some() {
                return Err(self.error(
                    at,
                    "an island must be a non-void element outside another island",
                ));
            }
            if island.names.len() > rib_state::MAX_VARIABLES {
                return Err(self.error(at, "an island supports up to 32 state variables"));
            }
            self.needs_browser = true;
            self.island = Some(island);
        }

        let (mut attrs, markers, text) = self.element_attributes(source_attrs, &tag, void, at)?;
        if !self.scope.is_empty() {
            if let Some(class) = attrs.iter_mut().find(|attr| attr.name == "class") {
                class
                    .parts
                    .get_or_insert_with(Vec::new)
                    .push(Part::Text(format!(" {}", self.scope)));
            } else {
                attrs.push(Attribute {
                    name: "class".into(),
                    parts: Some(vec![Part::Text(self.scope.into())]),
                    url: false,
                });
            }
        }
        push_static(output, &format!("<{name}"));
        let marker_index = opens_island.then(|| {
            let index = output.len();
            output.push(Op::IslandMarker(String::new()));
            index
        });
        push_static(output, &markers);
        for attr in attrs {
            let dynamic = attr.url
                || attr
                    .parts
                    .as_ref()
                    .is_some_and(|parts| parts.iter().any(|part| matches!(part, Part::Expr(_))));
            if dynamic {
                output.push(Op::Attribute(attr));
            } else {
                let mut text = String::new();
                write_attribute(&attr, &Context::empty(), "", &mut text);
                push_static(output, &text);
            }
        }
        push_static(output, ">");
        if let Some(text) = text {
            if self.tree.nodes[id]
                .children
                .iter()
                .any(|node| !matches!(self.tree.nodes[*node].data, AData::Text { ws: true, .. }))
            {
                return Err(self.error(
                    at,
                    "bind:text owns the element content; leave the element empty",
                ));
            }
            push_static(output, &text);
        } else {
            for &child in &self.tree.nodes[id].children {
                self.node(child, output)?;
            }
        }
        if !void {
            push_static(output, &format!("</{name}>"));
        }

        if let Some(index) = marker_index {
            let plan = self
                .island
                .take()
                .expect("island compiler scope")
                .plan
                .encode();
            let mut attribute = String::from(" data-rib-island=\"");
            escape(&plan, &mut attribute);
            attribute.push('"');
            output[index] = Op::IslandMarker(attribute);
        }
        Ok(())
    }

    fn directive<'s>(&self, attr: &'s Attr, at: usize) -> Result<(&'s str, usize), String> {
        if let AttrValue::Parts(parts) = &attr.value {
            if let [AttrPart::E { e, at }] = parts.as_slice() {
                return Ok((e, *at));
            }
        }
        Err(self.error(
            at,
            &format!("{} requires a single expression in braces", attr.name),
        ))
    }

    fn element_attributes(
        &mut self,
        source: &[Attr],
        tag: &str,
        void: bool,
        at: usize,
    ) -> Result<(Vec<Attribute>, String, Option<String>), String> {
        let mut normal = Vec::new();
        let mut markers = String::new();
        let mut clickable = false;
        let mut disabled = false;
        let mut initially_disabled = false;
        let mut bound_text = None;
        let mut visible = false;
        let mut expanded = false;
        for attr in source {
            if attr.name.starts_with("state:") {
                continue;
            }
            if let Some(option) = attr.name.strip_prefix("motion:") {
                self.motion_option(option, attr, void, at, &mut markers)?;
                continue;
            }
            let target = match attr.name.as_str() {
                "on:click" => None,
                "bind:text" => Some(Target::Text),
                "bind:disabled" => Some(Target::Disabled),
                "bind:visible" => Some(Target::Visible),
                "bind:expanded" => Some(Target::Expanded),
                _ => {
                    normal.push(attr.clone());
                    continue;
                }
            };
            let (source, offset) = self.directive(attr, at)?;
            let scope = self.island.as_ref().ok_or_else(|| {
                self.error(
                    at,
                    "declare state on a containing element before using browser directives",
                )
            })?;
            if let Some(target) = target {
                match target {
                    Target::Text
                        if void
                            || matches!(tag, "textarea" | "title" | "style")
                            || bound_text.is_some() =>
                    {
                        return Err(
                            self.error(at, "bind:text requires one non-void text container")
                        );
                    }
                    Target::Disabled
                        if !matches!(
                            tag,
                            "button"
                                | "input"
                                | "select"
                                | "textarea"
                                | "fieldset"
                                | "option"
                                | "optgroup"
                        ) || disabled =>
                    {
                        return Err(
                            self.error(at, "bind:disabled requires one disableable HTML control")
                        );
                    }
                    Target::Visible if visible => {
                        return Err(self.error(at, "bind:visible can only be declared once"));
                    }
                    Target::Expanded if expanded => {
                        return Err(self.error(at, "bind:expanded can only be declared once"));
                    }
                    _ => (),
                }
                let expression = compile_binding(source, &scope.names)
                    .map_err(|error| self.error(offset, &error))?;
                let initial = expression.evaluate(&scope.plan.initial);
                let scope = self.island.as_mut().unwrap();
                let index = scope.plan.bindings.len();
                let _ = write!(markers, " {}=\"{index}\"", target.marker());
                match target {
                    Target::Text => {
                        bound_text =
                            Some(initial.map(|value| value.to_string()).unwrap_or_default());
                    }
                    Target::Disabled => {
                        disabled = true;
                        initially_disabled = initial != Some(0);
                    }
                    Target::Visible => {
                        visible = true;
                        if initial.is_none_or(|value| value == 0) {
                            markers.push_str(" hidden");
                        }
                    }
                    Target::Expanded => {
                        expanded = true;
                        let value = initial.is_some_and(|value| value != 0);
                        let _ = write!(markers, " aria-expanded=\"{value}\"");
                    }
                }
                scope.plan.bindings.push(Binding(target, expression));
            } else {
                if tag != "button" || clickable {
                    return Err(self.error(at, "on:click requires one action on a button"));
                }
                let action = compile_action(source, &scope.names)
                    .map_err(|error| self.error(offset, &error))?;
                let scope = self.island.as_mut().unwrap();
                let _ = write!(markers, " data-rib-click=\"{}\"", scope.plan.actions.len());
                scope.plan.actions.push(action);
                clickable = true;
            }
        }
        if (clickable || disabled)
            && normal
                .iter()
                .any(|attr| attr.name.eq_ignore_ascii_case("disabled"))
        {
            return Err(self.error(at, "use bind:disabled for an interactive control"));
        }
        if visible
            && normal.iter().any(|attr| {
                attr.name.eq_ignore_ascii_case("hidden") || attr.name.eq_ignore_ascii_case("inert")
            })
        {
            return Err(self.error(at, "bind:visible manages the hidden and inert attributes"));
        }
        if expanded
            && normal
                .iter()
                .any(|attr| attr.name.eq_ignore_ascii_case("aria-expanded"))
        {
            return Err(self.error(at, "bind:expanded manages the aria-expanded attribute"));
        }
        if clickable || initially_disabled {
            markers.push_str(" disabled");
        }
        if clickable {
            // Keep an unhydrated action button inert. The runtime applies its initial binding after mount.
            if !normal
                .iter()
                .any(|attr| attr.name.eq_ignore_ascii_case("type"))
            {
                markers.push_str(" type=\"button\"");
            }
        }
        Ok((self.attributes(&normal, at)?, markers, bound_text))
    }

    fn motion_option(
        &mut self,
        name: &str,
        attr: &Attr,
        void: bool,
        at: usize,
        markers: &mut String,
    ) -> Result<(), String> {
        if void {
            return Err(self.error(at, "motion options require a non-void HTML element"));
        }
        let value = match &attr.value {
            AttrValue::Parts(parts) => match parts.as_slice() {
                [AttrPart::S(text)] => text.as_str(),
                [AttrPart::E { e, .. }] => e.trim(),
                _ => "",
            },
            AttrValue::Bool => "",
        };
        let valid = match name {
            "enter" | "exit" => Preset::parse(value).is_some(),
            "duration" | "exit-duration" | "delay" | "exit-delay" => milliseconds(value).is_some(),
            "easing" => Easing::parse(value).is_some(),
            _ => return Err(self.error(at, &format!("unknown motion option: {name}"))),
        };
        if !valid {
            return Err(self.error(at, &format!("invalid literal for motion:{name}")));
        }
        self.needs_motion |= matches!(name, "enter" | "exit") && value != "none";
        let _ = write!(markers, " data-rib-motion-{name}=\"{value}\"");
        Ok(())
    }
}

fn is_identifier(value: &str) -> bool {
    let mut chars = value.chars();
    chars.next().is_some_and(|c| c == '_' || c.is_alphabetic())
        && chars.all(|c| c == '_' || c.is_alphanumeric())
}

fn push_static(ops: &mut Vec<Op>, text: &str) {
    if let Some(Op::Static(run)) = ops.last_mut() {
        run.push_str(text);
    } else {
        ops.push(Op::Static(text.to_owned()));
    }
}

struct Context<'a> {
    root: &'a Value,
    local: Option<Local<'a>>,
}

struct Local<'a> {
    parent: &'a Context<'a>,
    item: (&'a str, &'a Value),
    index: Option<(&'a str, Value)>,
}

impl Context<'_> {
    fn empty() -> Self {
        Self {
            root: &Value::Null,
            local: None,
        }
    }

    fn get(&self, key: &str) -> Option<&Value> {
        if let Some(local) = &self.local {
            if key == local.item.0 {
                return Some(local.item.1);
            }
            if let Some((_, value)) = local.index.as_ref().filter(|(name, _)| *name == key) {
                return Some(value);
            }
            return local.parent.get(key);
        }
        self.root.get(key)
    }
}

impl Expr {
    fn value<'a>(&'a self, data: &'a Context) -> &'a Value {
        match self {
            Self::Literal(value) => value,
            Self::Not(expr) => {
                if truthy(expr.value(data)) {
                    &Value::Bool(false)
                } else {
                    &Value::Bool(true)
                }
            }
            Self::Path(path) => {
                let mut value = data.get(&path[0]);
                for key in &path[1..] {
                    value = value.and_then(|v| {
                        if let Value::Array(items) = v {
                            key.parse::<usize>().ok().and_then(|index| items.get(index))
                        } else {
                            v.get(key)
                        }
                    });
                }
                value.unwrap_or(&Value::Null)
            }
        }
    }
}

fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(v) => *v,
        Value::String(v) => !v.is_empty(),
        Value::Number(v) => v.as_f64().is_some_and(|v| v != 0.0),
        _ => true,
    }
}

fn escape(value: &str, output: &mut String) {
    for character in value.chars() {
        match character {
            '&' => output.push_str("&amp;"),
            '<' => output.push_str("&lt;"),
            '>' => output.push_str("&gt;"),
            '"' => output.push_str("&quot;"),
            '\'' => output.push_str("&#39;"),
            c => output.push(c),
        }
    }
}

fn write_value(value: &Value, output: &mut String, escaped: bool) {
    match value {
        Value::Null => (),
        Value::String(text) if escaped => escape(text, output),
        Value::String(text) => output.push_str(text),
        other if escaped => escape(&other.to_string(), output),
        other => {
            let _ = write!(output, "{other}");
        }
    }
}

impl Attribute {
    fn value(&self, data: &Context) -> Value {
        match self.parts.as_deref() {
            None => Value::Bool(true),
            Some([Part::Expr(expr)]) => expr.value(data).clone(),
            Some(parts) => {
                let mut value = String::new();
                for part in parts {
                    match part {
                        Part::Text(text) => value.push_str(text),
                        Part::Expr(expr) => write_value(expr.value(data), &mut value, false),
                    }
                }
                Value::String(value)
            }
        }
    }
}

fn write_attribute(attr: &Attribute, context: &Context, base: &str, out: &mut String) {
    let value = attr.value(context);
    if value.is_null()
        || (value == Value::Bool(false) && BOOLEAN_ATTRS.contains(&attr.name.as_str()))
    {
        return;
    }
    let mut url = String::new();
    if attr.url {
        write_value(&value, &mut url, false);
        let first = url.trim().split(['/', '?', '#']).next().unwrap_or_default();
        if let Some((scheme, _)) = first.split_once(':') {
            if !["http", "https", "mailto", "tel"]
                .iter()
                .any(|allowed| scheme.eq_ignore_ascii_case(allowed))
            {
                return;
            }
        }
    }
    out.push(' ');
    out.push_str(&attr.name);
    if attr.parts.is_none()
        || (value == Value::Bool(true) && BOOLEAN_ATTRS.contains(&attr.name.as_str()))
    {
        return;
    }
    out.push_str("=\"");
    if attr.url {
        let trimmed = url.trim();
        if !base.is_empty() && trimmed.starts_with('/') && !trimmed.starts_with("//") {
            escape(base, out);
        }
        escape(trimmed, out);
    } else {
        write_value(&value, out, true);
    }
    out.push('"');
}

fn render_ops(
    ops: &[Op],
    ctx: &Context,
    components: &Components,
    base: &str,
    slot: Option<&str>,
    out: &mut String,
    has_islands: &mut bool,
) {
    for op in ops {
        match op {
            Op::Static(text) => out.push_str(text),
            Op::IslandMarker(text) => {
                *has_islands = true;
                out.push_str(text);
            }
            Op::Expr(expr) => write_value(expr.value(ctx), out, true),
            Op::Attribute(attr) => write_attribute(attr, ctx, base, out),
            Op::If(branches, empty) => {
                let selected = branches
                    .iter()
                    .find(|(test, _)| truthy(test.value(ctx)))
                    .map_or(empty, |(_, branch)| branch);
                render_ops(selected, ctx, components, base, slot, out, has_islands);
            }
            Op::Each {
                list,
                item,
                index,
                body,
                empty,
            } => {
                if let Some(items) = list.value(ctx).as_array().filter(|items| !items.is_empty()) {
                    for (i, value) in items.iter().enumerate() {
                        let scope = Context {
                            root: ctx.root,
                            local: Some(Local {
                                parent: ctx,
                                item: (item, value),
                                index: index.as_deref().map(|name| (name, Value::from(i))),
                            }),
                        };
                        render_ops(body, &scope, components, base, slot, out, has_islands);
                    }
                } else {
                    render_ops(empty, ctx, components, base, slot, out, has_islands);
                }
            }
            Op::Component {
                name,
                attrs,
                children,
            } => {
                let Some(template) = components.get(name) else {
                    continue;
                };
                let props = Value::Object(
                    attrs
                        .iter()
                        .map(|attr| (attr.name.clone(), attr.value(ctx)))
                        .collect::<Map<_, _>>(),
                );
                let content = if children.is_empty() {
                    None
                } else {
                    let mut html = String::new();
                    render_ops(children, ctx, components, base, slot, &mut html, has_islands);
                    Some(html)
                };
                *has_islands |=
                    template.render_tracked(&props, components, base, content.as_deref(), out);
            }
            Op::Slot(fallback) => {
                if let Some(html) = slot {
                    out.push_str(html);
                } else {
                    render_ops(fallback, ctx, components, base, slot, out, has_islands);
                }
            }
        }
    }
}
