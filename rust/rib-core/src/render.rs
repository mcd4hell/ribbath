//! Compile native `.rib` templates into optimized HTML render instructions.
//!
//! Static HTML runs, scoped classes, and constant attributes are folded at
//! compile time. Requests evaluate rich expressions, `{@const}` bindings,
//! conditionals, loops, components with named slots, compiled WASM islands,
//! and `{#await}` streaming suspense boundaries.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write;

use rib_state::motion::{Easing, Preset, milliseconds};
use rib_state::{Binding, Plan, Target, compile as compile_binding, compile_action};
use serde_json::{Map, Value};

use crate::css::scope_css;
use crate::escape::escape_html;
use crate::expr::{Expr, Lookup, is_identifier, parse_expr, truthy};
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

/// Declared render strategy from an optional `@render = "..."` header directive.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum RenderMode {
    #[default]
    Auto,
    Static,
    Dynamic,
    Stream,
}

/// A single compile-time typed prop declaration from `@props { name: Type }`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PropDecl {
    pub name: String,
    pub ty: String,
}

/// Deferred `{#await}` boundary captured during a streaming shell render.
#[derive(Debug, Clone)]
pub struct SuspenseSlot {
    pub id: usize,
    pub key: String,
    pub then_binding: Option<String>,
    pub then_ops: Vec<Op>,
    pub catch_binding: Option<String>,
    pub catch_ops: Vec<Op>,
}

/// Result of rendering the initial shell of a streaming SSR page.
#[derive(Debug)]
pub struct StreamShell {
    pub html: String,
    pub has_islands: bool,
    pub pending: Vec<SuspenseSlot>,
}

#[derive(Debug, Clone)]
pub struct Template {
    pub(crate) ops: Vec<Op>,
    pub css: String,
    pub references: BTreeSet<String>,
    pub needs_browser: bool,
    pub needs_motion: bool,
    pub props: Vec<PropDecl>,
    pub render_mode: RenderMode,
    min_capacity: usize,
    has_await: bool,
}

#[derive(Debug, Clone)]
pub(crate) enum Op {
    Static(String),
    IslandMarker(String),
    Expr(Expr),
    Const {
        name: String,
        expr: Expr,
    },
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
        named_slots: BTreeMap<String, Vec<Op>>,
    },
    Slot {
        name: String,
        fallback: Vec<Op>,
    },
    Await {
        key: String,
        expr: Expr,
        pending: Vec<Op>,
        then_binding: Option<String>,
        then_ops: Vec<Op>,
        catch_binding: Option<String>,
        catch_ops: Vec<Op>,
    },
}

#[derive(Debug, Clone)]
pub(crate) struct Attribute {
    pub(crate) name: String,
    pub(crate) parts: Option<Vec<Part>>,
    pub(crate) url: bool,
}

#[derive(Debug, Clone)]
pub(crate) enum Part {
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
    has_await: bool,
}

#[derive(Default)]
struct Island {
    names: Vec<String>,
    plan: Plan,
}

/// Directives extracted from the top of a `.rib` source file before HTML parsing.
struct HeaderDirectives {
    props: Vec<PropDecl>,
    render_mode: RenderMode,
    cleaned_source: String,
}

fn extract_header_directives(name: &str, source: &str) -> Result<HeaderDirectives, String> {
    let mut props = Vec::new();
    let mut render_mode = RenderMode::Auto;
    let mut cleaned = String::with_capacity(source.len());
    let mut pos = 0usize;
    let bytes = source.as_bytes();

    while pos < bytes.len() {
        let ws_start = pos;
        while pos < bytes.len() && bytes[pos].is_ascii_whitespace() {
            pos += 1;
        }
        cleaned.push_str(&source[ws_start..pos]);

        let rest = &source[pos..];
        if let Some(after_props) = rest.strip_prefix("@props") {
            let mut offset = "@props".len();
            let trimmed = after_props.trim_start();
            offset += after_props.len() - trimmed.len();
            if !trimmed.starts_with('{') {
                return Err(format!("{name}: expected `{{` after `@props`"));
            }
            let brace_start = pos + offset;
            let mut depth = 0usize;
            let mut end = None;
            for (rel, ch) in source[brace_start..].char_indices() {
                match ch {
                    '{' => depth += 1,
                    '}' => {
                        depth -= 1;
                        if depth == 0 {
                            end = Some(brace_start + rel + 1);
                            break;
                        }
                    }
                    _ => {}
                }
            }
            let Some(block_end) = end else {
                return Err(format!("{name}: unclosed `@props {{ ... }}` block"));
            };
            let inner = &source[brace_start + 1..block_end - 1];
            for entry in split_top_level_commas(inner) {
                let entry = entry.trim();
                if entry.is_empty() {
                    continue;
                }
                let Some((field, ty)) = entry.split_once(':') else {
                    return Err(format!(
                        "{name}: expected `field: Type` inside `@props`, found `{entry}`"
                    ));
                };
                let field = field.trim();
                let ty = ty.trim();
                if !is_identifier(field) || ty.is_empty() {
                    return Err(format!("{name}: invalid `@props` entry `{entry}`"));
                }
                props.push(PropDecl {
                    name: field.to_owned(),
                    ty: ty.to_owned(),
                });
            }
            blank_preserving_newlines(&source[pos..block_end], &mut cleaned);
            pos = block_end;
            continue;
        }

        if let Some(after_render) = rest.strip_prefix("@render") {
            let line_end = after_render
                .find('\n')
                .map_or(source.len(), |n| pos + "@render".len() + n);
            let stmt = source[pos + "@render".len()..line_end].trim();
            let Some(rhs) = stmt.strip_prefix('=') else {
                return Err(format!("{name}: expected `@render = \"static\" | \"dynamic\" | \"stream\"`"));
            };
            let mode = rhs.trim().trim_end_matches(';').trim().trim_matches('"').trim_matches('\'');
            render_mode = match mode {
                "static" => RenderMode::Static,
                "dynamic" => RenderMode::Dynamic,
                "stream" => RenderMode::Stream,
                other => {
                    return Err(format!(
                        "{name}: unknown `@render` mode `{other}` (expected static, dynamic, or stream)"
                    ));
                }
            };
            blank_preserving_newlines(&source[pos..line_end], &mut cleaned);
            pos = line_end;
            continue;
        }

        cleaned.push_str(&source[pos..]);
        break;
    }

    Ok(HeaderDirectives {
        props,
        render_mode,
        cleaned_source: cleaned,
    })
}

fn split_top_level_commas(input: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut start = 0usize;
    let mut angle = 0usize;
    let mut paren = 0usize;
    let mut bracket = 0usize;
    for (idx, ch) in input.char_indices() {
        match ch {
            '<' => angle += 1,
            '>' => angle = angle.saturating_sub(1),
            '(' => paren += 1,
            ')' => paren = paren.saturating_sub(1),
            '[' => bracket += 1,
            ']' => bracket = bracket.saturating_sub(1),
            ',' | '\n' if angle == 0 && paren == 0 && bracket == 0 => {
                out.push(&input[start..idx]);
                start = idx + ch.len_utf8();
            }
            _ => {}
        }
    }
    if start < input.len() {
        out.push(&input[start..]);
    }
    out
}

fn blank_preserving_newlines(slice: &str, out: &mut String) {
    for ch in slice.chars() {
        if ch == '\n' {
            out.push('\n');
        } else {
            out.push(' ');
        }
    }
}

impl Template {
    pub fn compile(name: &str, source: &str) -> Result<Self, String> {
        // Keep Markdown output literal: braces in prose and code fences are content.
        if name.ends_with(".md") {
            let html = markdown::to_html(source);
            return Ok(Self {
                min_capacity: html.len(),
                ops: vec![Op::Static(html)],
                css: String::new(),
                references: BTreeSet::new(),
                needs_browser: false,
                needs_motion: false,
                props: Vec::new(),
                render_mode: RenderMode::Auto,
                has_await: false,
            });
        }
        let directives = extract_header_directives(name, source)?;
        let split = split_source(&directives.cleaned_source);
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
        let source_u16 = u16s(&directives.cleaned_source);
        let mut compiler = Compiler {
            name,
            source: &source_u16,
            tree: &tree,
            scope: &scope,
            references: BTreeSet::new(),
            island: None,
            needs_browser: false,
            needs_motion: false,
            has_await: false,
        };
        let ops = compiler.children(0)?;
        let min_capacity = estimate_capacity(&ops);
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
            props: directives.props,
            render_mode: directives.render_mode,
            min_capacity,
            has_await: compiler.has_await,
        })
    }

    /// Lower-bound HTML buffer capacity computed at compile time to avoid reallocations.
    pub fn min_capacity(&self) -> usize {
        self.min_capacity
    }

    /// Whether the template contains any `{#await}` streaming suspense boundaries.
    pub fn has_await(&self) -> bool {
        self.has_await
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
        let named = BTreeMap::new();
        let slots = Slots {
            default: slot,
            named: &named,
        };
        let mut ctx = Context::new(data);
        let mut state = RenderState::sync();
        render_ops(&self.ops, &mut ctx, components, base, &slots, output, &mut state);
        state.has_islands
    }

    /// Render the initial HTML shell for Out-of-Order Streaming SSR, collecting
    /// pending `{#await}` boundaries whose keys are present in `deferred_keys`.
    pub fn render_stream_shell(
        &self,
        data: &Value,
        components: &Components,
        base: &str,
        slot: Option<&str>,
        deferred_keys: &BTreeSet<String>,
    ) -> StreamShell {
        let named = BTreeMap::new();
        let slots = Slots {
            default: slot,
            named: &named,
        };
        let mut ctx = Context::new(data);
        let mut state = RenderState::streaming(deferred_keys);
        let mut html = String::with_capacity(self.min_capacity.max(256));
        render_ops(&self.ops, &mut ctx, components, base, &slots, &mut html, &mut state);
        StreamShell {
            html,
            has_islands: state.has_islands,
            pending: state.pending,
        }
    }

    /// Render a resolved or rejected `{#await}` chunk once its async future completes.
    pub fn render_suspense_chunk(
        slot: &SuspenseSlot,
        result: Result<&Value, &str>,
        root_data: &Value,
        components: &Components,
        base: &str,
    ) -> (String, bool) {
        let named = BTreeMap::new();
        let slots = Slots {
            default: None,
            named: &named,
        };
        let mut ctx = Context::new(root_data);
        let mut state = RenderState::sync();
        let mut html = String::with_capacity(128);
        match result {
            Ok(val) => {
                let saved = ctx.mark();
                if let Some(binding) = &slot.then_binding {
                    ctx.push_borrowed(binding, val);
                }
                render_ops(
                    &slot.then_ops,
                    &mut ctx,
                    components,
                    base,
                    &slots,
                    &mut html,
                    &mut state,
                );
                ctx.restore(saved);
            }
            Err(message) => {
                let saved = ctx.mark();
                if let Some(binding) = &slot.catch_binding {
                    ctx.push_owned(
                        binding,
                        Value::Object(Map::from_iter([(
                            "message".into(),
                            Value::String(message.to_owned()),
                        )])),
                    );
                }
                render_ops(
                    &slot.catch_ops,
                    &mut ctx,
                    components,
                    base,
                    &slots,
                    &mut html,
                    &mut state,
                );
                ctx.restore(saved);
            }
        }
        (html, state.has_islands)
    }

    /// Collect all free root identifiers referenced by this template (used by AOT codegen).
    pub fn referenced_roots(&self) -> BTreeSet<String> {
        let mut roots = BTreeSet::new();
        let bound = BTreeSet::new();
        collect_ops_roots(&self.ops, &bound, &mut roots);
        roots
    }
}

fn estimate_capacity(ops: &[Op]) -> usize {
    let mut total = 0usize;
    for op in ops {
        match op {
            Op::Static(s) | Op::IslandMarker(s) => total += s.len(),
            Op::Expr(_) => total += 16,
            Op::Const { .. } => {}
            Op::Attribute(_) => total += 24,
            Op::If(branches, else_ops) => {
                let max_branch = branches
                    .iter()
                    .map(|(_, ops)| estimate_capacity(ops))
                    .chain(std::iter::once(estimate_capacity(else_ops)))
                    .max()
                    .unwrap_or(0);
                total += max_branch;
            }
            Op::Each { body, empty, .. } => {
                total += (estimate_capacity(body) * 4).max(estimate_capacity(empty));
            }
            Op::Component { children, .. } => total += 64 + estimate_capacity(children),
            Op::Slot { fallback, .. } => total += estimate_capacity(fallback).max(32),
            Op::Await {
                pending, then_ops, ..
            } => total += estimate_capacity(pending).max(estimate_capacity(then_ops)) + 64,
        }
    }
    total
}

fn collect_ops_roots(ops: &[Op], bound: &BTreeSet<String>, out: &mut BTreeSet<String>) {
    let mut scope = bound.clone();
    for op in ops {
        match op {
            Op::Static(_) | Op::IslandMarker(_) => {}
            Op::Expr(expr) => expr.collect_roots(&scope, out),
            Op::Const { name, expr } => {
                expr.collect_roots(&scope, out);
                scope.insert(name.clone());
            }
            Op::Attribute(attr) => {
                if let Some(parts) = &attr.parts {
                    for part in parts {
                        if let Part::Expr(expr) = part {
                            expr.collect_roots(&scope, out);
                        }
                    }
                }
            }
            Op::If(branches, else_ops) => {
                for (cond, body) in branches {
                    cond.collect_roots(&scope, out);
                    collect_ops_roots(body, &scope, out);
                }
                collect_ops_roots(else_ops, &scope, out);
            }
            Op::Each {
                list,
                item,
                index,
                body,
                empty,
            } => {
                list.collect_roots(&scope, out);
                let mut inner = scope.clone();
                inner.insert(item.clone());
                if let Some(idx) = index {
                    inner.insert(idx.clone());
                }
                collect_ops_roots(body, &inner, out);
                collect_ops_roots(empty, &scope, out);
            }
            Op::Component {
                attrs,
                children,
                named_slots,
                ..
            } => {
                for attr in attrs {
                    if let Some(parts) = &attr.parts {
                        for part in parts {
                            if let Part::Expr(expr) = part {
                                expr.collect_roots(&scope, out);
                            }
                        }
                    }
                }
                collect_ops_roots(children, &scope, out);
                for slot_ops in named_slots.values() {
                    collect_ops_roots(slot_ops, &scope, out);
                }
            }
            Op::Slot { fallback, .. } => collect_ops_roots(fallback, &scope, out),
            Op::Await {
                expr,
                pending,
                then_binding,
                then_ops,
                catch_binding,
                catch_ops,
                ..
            } => {
                expr.collect_roots(&scope, out);
                collect_ops_roots(pending, &scope, out);
                let mut then_scope = scope.clone();
                if let Some(b) = then_binding {
                    then_scope.insert(b.clone());
                }
                collect_ops_roots(then_ops, &then_scope, out);
                let mut catch_scope = scope.clone();
                if let Some(b) = catch_binding {
                    catch_scope.insert(b.clone());
                }
                collect_ops_roots(catch_ops, &catch_scope, out);
            }
        }
    }
}

impl Compiler<'_> {
    fn error(&self, at: usize, message: &str) -> String {
        RibHatasi::new(message, Some(self.source), Some(at), Some(self.name)).message()
    }

    fn expression(&self, source: &str, at: usize) -> Result<Expr, String> {
        parse_expr(source).map_err(|msg| self.error(at, &msg))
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
                escape_html(data, &mut text);
                push_static(ops, &text);
            }
            AData::Expr { expr, at } => ops.push(Op::Expr(self.expression(expr, *at)?)),
            AData::Const { name, expr, at } => {
                if !is_identifier(name) {
                    return Err(self.error(*at, "expected an identifier in {@const}"));
                }
                ops.push(Op::Const {
                    name: name.clone(),
                    expr: self.expression(expr, *at)?,
                });
            }
            AData::Element { name, attrs, at } => {
                self.element(id, name, attrs, *at, ops)?;
            }
            AData::Component { name, attrs, at } => {
                self.references.insert(name.clone());
                let mut default_children = Vec::new();
                let mut named_slots: BTreeMap<String, Vec<Op>> = BTreeMap::new();
                for &child_id in &self.tree.nodes[id].children {
                    if let AData::Element {
                        name: el_name,
                        attrs: el_attrs,
                        at: el_at,
                    } = &self.tree.nodes[child_id].data
                    {
                        if let Some(slot_name) = static_slot_attr(el_attrs) {
                            let stripped: Vec<Attr> = el_attrs
                                .iter()
                                .filter(|a| a.name != "slot")
                                .cloned()
                                .collect();
                            let entry = named_slots.entry(slot_name).or_default();
                            self.element(child_id, el_name, &stripped, *el_at, entry)?;
                            continue;
                        }
                    }
                    self.node(child_id, &mut default_children)?;
                }
                ops.push(Op::Component {
                    name: name.clone(),
                    attrs: self.attributes(attrs, *at)?,
                    children: default_children,
                    named_slots,
                });
            }
            AData::Slot { attrs, at, .. } => {
                let slot_name = match attrs.iter().find(|attr| attr.name == "name") {
                    None => "default".to_owned(),
                    Some(attr) => match &attr.value {
                        AttrValue::Parts(parts) => match parts.as_slice() {
                            [AttrPart::S(name)] if !name.trim().is_empty() => {
                                name.trim().to_owned()
                            }
                            _ => {
                                return Err(self.error(
                                    *at,
                                    "slot name must be a non-empty static string",
                                ));
                            }
                        },
                        AttrValue::Bool => {
                            return Err(self.error(*at, "slot name requires a string value"));
                        }
                    },
                };
                ops.push(Op::Slot {
                    name: slot_name,
                    fallback: self.children(id)?,
                });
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
            AData::Await {
                expr,
                at,
                pending,
                then,
                catch,
            } => {
                self.has_await = true;
                let parsed = self.expression(expr, *at)?;
                let key = expr.trim().to_owned();
                let pending_ops = pending
                    .map(|id| self.children(id))
                    .transpose()?
                    .unwrap_or_default();
                let (then_binding, then_ops) = if let Some(then_id) = then {
                    let binding = match &self.tree.nodes[*then_id].data {
                        AData::Branch { value, .. } => value.clone(),
                        _ => None,
                    };
                    (binding, self.children(*then_id)?)
                } else {
                    (None, Vec::new())
                };
                let (catch_binding, catch_ops) = if let Some(catch_id) = catch {
                    let binding = match &self.tree.nodes[*catch_id].data {
                        AData::Branch { value, .. } => value.clone(),
                        _ => None,
                    };
                    (binding, self.children(*catch_id)?)
                } else {
                    (None, Vec::new())
                };
                ops.push(Op::Await {
                    key,
                    expr: parsed,
                    pending: pending_ops,
                    then_binding,
                    then_ops,
                    catch_binding,
                    catch_ops,
                });
            }
            AData::Html { at, .. } => {
                return Err(self.error(
                    *at,
                    "raw {@html} is disabled in native templates; use escaped expressions",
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
        let empty_ctx = Context::new(&Value::Null);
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
                write_attribute(&attr, &empty_ctx, "", &mut text);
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
            escape_html(&plan, &mut attribute);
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
        if clickable
            && !normal
                .iter()
                .any(|attr| attr.name.eq_ignore_ascii_case("type"))
        {
            markers.push_str(" type=\"button\"");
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

fn static_slot_attr(attrs: &[Attr]) -> Option<String> {
    let attr = attrs.iter().find(|a| a.name == "slot")?;
    if let AttrValue::Parts(parts) = &attr.value {
        if let [AttrPart::S(name)] = parts.as_slice() {
            let trimmed = name.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_owned());
            }
        }
    }
    None
}

fn push_static(ops: &mut Vec<Op>, text: &str) {
    if let Some(Op::Static(run)) = ops.last_mut() {
        run.push_str(text);
    } else {
        ops.push(Op::Static(text.to_owned()));
    }
}

enum LocalVal<'a> {
    Borrowed(&'a str, &'a Value),
    Owned(&'a str, Value),
}

impl LocalVal<'_> {
    fn key(&self) -> &str {
        match self {
            Self::Borrowed(k, _) | Self::Owned(k, _) => k,
        }
    }

    fn val(&self) -> &Value {
        match self {
            Self::Borrowed(_, v) => v,
            Self::Owned(_, v) => v,
        }
    }
}

struct Context<'a> {
    root: &'a Value,
    locals: Vec<LocalVal<'a>>,
}

impl<'a> Context<'a> {
    fn new(root: &'a Value) -> Self {
        Self {
            root,
            locals: Vec::new(),
        }
    }

    fn mark(&self) -> usize {
        self.locals.len()
    }

    fn restore(&mut self, mark: usize) {
        self.locals.truncate(mark);
    }

    fn push_borrowed(&mut self, key: &'a str, val: &'a Value) {
        self.locals.push(LocalVal::Borrowed(key, val));
    }

    fn push_owned(&mut self, key: &'a str, val: Value) {
        self.locals.push(LocalVal::Owned(key, val));
    }
}

impl Lookup for Context<'_> {
    fn get(&self, key: &str) -> Option<&Value> {
        for entry in self.locals.iter().rev() {
            if entry.key() == key {
                return Some(entry.val());
            }
        }
        self.root.get(key)
    }
}

struct Slots<'a> {
    default: Option<&'a str>,
    named: &'a BTreeMap<String, String>,
}

struct RenderState<'a> {
    has_islands: bool,
    deferred_keys: Option<&'a BTreeSet<String>>,
    pending: Vec<SuspenseSlot>,
}

impl<'a> RenderState<'a> {
    fn sync() -> Self {
        Self {
            has_islands: false,
            deferred_keys: None,
            pending: Vec::new(),
        }
    }

    fn streaming(deferred_keys: &'a BTreeSet<String>) -> Self {
        Self {
            has_islands: false,
            deferred_keys: Some(deferred_keys),
            pending: Vec::new(),
        }
    }
}

fn write_value(value: &Value, output: &mut String, escaped: bool) {
    match value {
        Value::Null => (),
        Value::String(text) if escaped => escape_html(text, output),
        Value::String(text) => output.push_str(text),
        Value::Number(n) => {
            let _ = write!(output, "{n}");
        }
        Value::Bool(b) => output.push_str(if *b { "true" } else { "false" }),
        other if escaped => escape_html(&other.to_string(), output),
        other => {
            let _ = write!(output, "{other}");
        }
    }
}

impl Attribute {
    fn value(&self, data: &Context<'_>) -> Value {
        match self.parts.as_deref() {
            None => Value::Bool(true),
            Some([Part::Expr(expr)]) => expr.eval(data).into_owned(),
            Some(parts) => {
                let mut value = String::new();
                for part in parts {
                    match part {
                        Part::Text(text) => value.push_str(text),
                        Part::Expr(expr) => write_value(&expr.eval(data), &mut value, false),
                    }
                }
                Value::String(value)
            }
        }
    }
}

fn write_attribute(attr: &Attribute, context: &Context<'_>, base: &str, out: &mut String) {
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
            escape_html(base, out);
        }
        escape_html(trimmed, out);
    } else {
        write_value(&value, out, true);
    }
    out.push('"');
}

fn render_ops<'a>(
    ops: &'a [Op],
    ctx: &mut Context<'a>,
    components: &'a Components,
    base: &str,
    slots: &Slots<'_>,
    out: &mut String,
    state: &mut RenderState<'_>,
) {
    let block_mark = ctx.mark();
    for op in ops {
        match op {
            Op::Static(text) => out.push_str(text),
            Op::IslandMarker(text) => {
                state.has_islands = true;
                out.push_str(text);
            }
            Op::Expr(expr) => write_value(&expr.eval(ctx), out, true),
            Op::Const { name, expr } => {
                let value = expr.eval(ctx).into_owned();
                ctx.push_owned(name.as_str(), value);
            }
            Op::Attribute(attr) => write_attribute(attr, ctx, base, out),
            Op::If(branches, empty) => {
                let selected = branches
                    .iter()
                    .find(|(test, _)| truthy(&test.eval(ctx)))
                    .map_or(empty, |(_, branch)| branch);
                render_ops(selected, ctx, components, base, slots, out, state);
            }
            Op::Each {
                list,
                item,
                index,
                body,
                empty,
            } => {
                let evaluated = list.eval(ctx).into_owned();
                if let Some(items) = evaluated.as_array().filter(|items| !items.is_empty()) {
                    for (i, value) in items.iter().enumerate() {
                        let loop_mark = ctx.mark();
                        ctx.push_owned(item.as_str(), value.clone());
                        if let Some(idx_name) = index {
                            ctx.push_owned(idx_name.as_str(), Value::from(i));
                        }
                        render_ops(body, ctx, components, base, slots, out, state);
                        ctx.restore(loop_mark);
                    }
                } else {
                    render_ops(empty, ctx, components, base, slots, out, state);
                }
            }
            Op::Component {
                name,
                attrs,
                children,
                named_slots,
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
                let default_html = if children.is_empty() {
                    None
                } else {
                    let mut html = String::new();
                    render_ops(children, ctx, components, base, slots, &mut html, state);
                    Some(html)
                };
                let mut rendered_named = BTreeMap::new();
                for (slot_name, slot_ops) in named_slots {
                    let mut html = String::new();
                    render_ops(slot_ops, ctx, components, base, slots, &mut html, state);
                    rendered_named.insert(slot_name.clone(), html);
                }
                let child_slots = Slots {
                    default: default_html.as_deref(),
                    named: &rendered_named,
                };
                let mut child_ctx = Context::new(&props);
                render_ops(
                    &template.ops,
                    &mut child_ctx,
                    components,
                    base,
                    &child_slots,
                    out,
                    state,
                );
            }
            Op::Slot { name, fallback } => {
                let injected = if name == "default" {
                    slots.default
                } else {
                    slots.named.get(name).map(String::as_str)
                };
                if let Some(html) = injected {
                    out.push_str(html);
                } else {
                    render_ops(fallback, ctx, components, base, slots, out, state);
                }
            }
            Op::Await {
                key,
                expr,
                pending,
                then_binding,
                then_ops,
                catch_binding,
                catch_ops,
            } => {
                let is_deferred = state
                    .deferred_keys
                    .is_some_and(|keys| keys.contains(key));
                if is_deferred {
                    let slot_id = state.pending.len();
                    let _ = write!(out, "<div id=\"rp-{slot_id}\" style=\"display:contents\">");
                    render_ops(pending, ctx, components, base, slots, out, state);
                    out.push_str("</div>");
                    state.pending.push(SuspenseSlot {
                        id: slot_id,
                        key: key.clone(),
                        then_binding: then_binding.clone(),
                        then_ops: then_ops.clone(),
                        catch_binding: catch_binding.clone(),
                        catch_ops: catch_ops.clone(),
                    });
                } else {
                    let val = expr.eval(ctx).into_owned();
                    if val.is_null() {
                        render_ops(pending, ctx, components, base, slots, out, state);
                    } else {
                        let await_mark = ctx.mark();
                        if let Some(binding) = then_binding {
                            ctx.push_owned(binding.as_str(), val);
                        }
                        render_ops(then_ops, ctx, components, base, slots, out, state);
                        ctx.restore(await_mark);
                    }
                }
            }
        }
    }
    ctx.restore(block_mark);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn renders_rich_expressions_const_named_slots_and_filters() {
        let mut components = Components::new();
        components.insert(
            "Card".into(),
            Template::compile(
                "components/Card.rib",
                "<article><header><slot name=\"header\">Default Header</slot></header><div><slot /></div></article>",
            )
            .unwrap(),
        );
        let page = Template::compile(
            "pages/index.rib",
            r#"@props { price: i64, qty: i64, title: String }
@render = "stream"
{@const total = price * qty}
<Card>
  <h2 slot="header">{title | trim | upper}</h2>
  {#if total >= 100 && title | len > 0}
    <p>Total: {total} ({subtitle ?? "Standard"})</p>
  {/if}
</Card>"#,
        )
        .unwrap();

        assert_eq!(page.render_mode, RenderMode::Stream);
        assert_eq!(page.props.len(), 3);
        let mut html = String::new();
        page.render(
            &json!({ "price": 25, "qty": 4, "title": "  hello  " }),
            &components,
            "",
            None,
            &mut html,
        );
        assert!(html.contains("<header><h2>HELLO</h2></header>"), "{html}");
        assert!(html.contains("<p>Total: 100 (Standard)</p>"), "{html}");
    }

    #[test]
    fn streaming_shell_captures_deferred_await_and_renders_chunks() {
        let page = Template::compile(
            "pages/post.rib",
            "<h1>{title}</h1>{#await comments}<p>Loading...</p>{:then list}<ul>{#each list as c}<li>{c}</li>{/each}</ul>{:catch err}<p>Err: {err.message}</p>{/await}",
        )
        .unwrap();
        assert!(page.has_await());
        let data = json!({ "title": "Rust SSR" });
        let deferred = BTreeSet::from(["comments".to_owned()]);
        let shell = page.render_stream_shell(&data, &Components::new(), "", None, &deferred);
        assert!(shell.html.contains("<h1>Rust SSR</h1>"));
        assert!(shell.html.contains("<div id=\"rp-0\" style=\"display:contents\"><p>Loading...</p></div>"));
        assert_eq!(shell.pending.len(), 1);

        let (chunk_ok, _) = Template::render_suspense_chunk(
            &shell.pending[0],
            Ok(&json!(["first", "<second>"])),
            &data,
            &Components::new(),
            "",
        );
        assert_eq!(chunk_ok, "<ul><li>first</li><li>&lt;second&gt;</li></ul>");

        let (chunk_err, _) = Template::render_suspense_chunk(
            &shell.pending[0],
            Err("db timeout"),
            &data,
            &Components::new(),
            "",
        );
        assert_eq!(chunk_err, "<p>Err: db timeout</p>");
    }
}
