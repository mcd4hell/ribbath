//! Ribbath `.rib` şablon ayrıştırıcısı — `src/compiler/parse.js`'in Rust karşılığı.
//!
//! JS dizesi UTF-16 kod birimleri üzerinde çalışır; `at` konumları JS ile
//! birebir eşleşsin diye burada da UTF-16 üzerinde işlenir.
//!
//! Ağaç, JS'teki gibi `owner` geri-referansı taşımak için arena (`Vec<ANode>`)
//! üzerinde kurulur; JSON çıktısında `owner` (döngüsel) alanı yazılmaz.

use serde_json::{json, Value};

const VOID: &[&str] = &[
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr",
];

/// JS `RibHatasi` karşılığı.
#[derive(Debug, Clone)]
pub struct RibHatasi {
    pub mesaj: String,
    pub satir: usize,
    pub sutun: usize,
    pub dosya: Option<String>,
}

impl RibHatasi {
    pub fn new(mesaj: impl Into<String>, kaynak: Option<&[u16]>, konum: Option<usize>, dosya: Option<&str>) -> Self {
        let mut satir = 1usize;
        let mut sutun = 1usize;
        if let (Some(k), Some(konum)) = (kaynak, konum) {
            let n = konum.min(k.len());
            for &c in &k[..n] {
                if c == 10 {
                    satir += 1;
                    sutun = 1;
                } else {
                    sutun += 1;
                }
            }
        }
        RibHatasi { mesaj: mesaj.into(), satir, sutun, dosya: dosya.map(|s| s.to_string()) }
    }

    pub fn message(&self) -> String {
        let dosya = self.dosya.as_ref().map(|d| format!("{}:", d)).unwrap_or_default();
        format!("{}{}:{} {}", dosya, self.satir, self.sutun, self.mesaj)
    }
}

// ------------------------------------------------------------ UTF-16 yardımcılar

pub fn u16s(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

pub fn u16_to_string(s: &[u16]) -> String {
    String::from_utf16_lossy(s)
}

/// JS `\s`.
pub fn is_js_space(c: u16) -> bool {
    matches!(c,
        0x09 | 0x0A | 0x0B | 0x0C | 0x0D | 0x20 | 0xA0 | 0x1680
        | 0x2000..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000 | 0xFEFF)
}

fn is_word(c: u16) -> bool {
    (c >= 'a' as u16 && c <= 'z' as u16) || (c >= 'A' as u16 && c <= 'Z' as u16) || (c >= '0' as u16 && c <= '9' as u16) || c == '_' as u16
}

fn is_ascii_alpha(c: u16) -> bool {
    (c >= 'a' as u16 && c <= 'z' as u16) || (c >= 'A' as u16 && c <= 'Z' as u16)
}

/// JS `String.trim()`.
pub fn js_trim(s: &[u16]) -> &[u16] {
    let mut a = 0;
    let mut b = s.len();
    while a < b && is_js_space(s[a]) {
        a += 1;
    }
    while b > a && is_js_space(s[b - 1]) {
        b -= 1;
    }
    &s[a..b]
}

pub fn trim_str(s: &str) -> &str {
    s.trim_matches(is_js_space_char)
}

fn is_js_space_char(c: char) -> bool {
    // Rust `char::is_whitespace` + JS ekleri
    c.is_whitespace() || c == '\u{FEFF}'
}

/// JS `indexOf`.
pub fn index_of(haystack: &[u16], needle: &[u16], from: usize) -> Option<usize> {
    if needle.is_empty() {
        return Some(from.min(haystack.len()));
    }
    if haystack.len() < needle.len() {
        return None;
    }
    let start = from.min(haystack.len());
    let mut i = start;
    while i + needle.len() <= haystack.len() {
        if &haystack[i..i + needle.len()] == needle {
            return Some(i);
        }
        i += 1;
    }
    None
}

fn index_of_unit(haystack: &[u16], unit: u16, from: usize) -> Option<usize> {
    let start = from.min(haystack.len());
    (start..haystack.len()).find(|&i| haystack[i] == unit)
}

fn eq_ci(a: &[u16], b: &str) -> bool {
    let bu = u16s(b);
    a.len() == bu.len()
        && a.iter().zip(bu.iter()).all(|(&x, &y)| {
            let x = if x >= 'A' as u16 && x <= 'Z' as u16 { x + 32 } else { x };
            let y = if y >= 'A' as u16 && y <= 'Z' as u16 { y + 32 } else { y };
            x == y
        })
}

// ------------------------------------------------------------ kaynak bölme

pub struct SplitSource {
    pub script: String,
    pub script_offset: usize,
    pub style: String,
    pub server_script: String,
    pub server_offset: usize,
    pub template: String,
}

/// Üst seviye <script> ve <style> bloklarını ayıklar.
pub fn split_source(src: &str) -> SplitSource {
    let s = u16s(src);
    let mut script = String::new();
    let mut script_offset = 0usize;
    let mut style = String::new();
    let mut server_script = String::new();
    let mut server_offset = 0usize;
    let mut template = s.clone();

    let mut pos = 0usize;
    while let Some(start) = find_tag_open(&s, "script", pos) {
        let close = match find_tag_close_ci(&s, "script", start.content_start) {
            Some(c) => c,
            None => break,
        };
        let attrs = &s[start.attrs_start..start.content_start.saturating_sub(1)];
        let is_server = context_sunucu(attrs);
        let content = u16_to_string(&s[start.content_start..close.start]);
        if is_server {
            server_script = content;
            server_offset = start.content_start;
        } else {
            script = content;
            script_offset = start.content_start;
        }
        let len = close.end - start.tag_start;
        blank_range(&mut template, start.tag_start, len);
        pos = close.end;
    }

    if let Some(st) = find_style(&template) {
        style = u16_to_string(&template[st.content_start..st.content_end]);
        let len = st.after - st.tag_start;
        blank_range(&mut template, st.tag_start, len);
    }

    SplitSource { script, script_offset, style, server_script, server_offset, template: u16_to_string(&template) }
}

struct TagOpen {
    tag_start: usize,
    attrs_start: usize,
    content_start: usize,
}

struct TagClose {
    start: usize,
    end: usize,
}

fn blank_range(t: &mut [u16], start: usize, len: usize) {
    let end = (start + len).min(t.len());
    for slot in t.iter_mut().take(end).skip(start) {
        *slot = ' ' as u16;
    }
}

fn find_tag_open(s: &[u16], name: &str, from: usize) -> Option<TagOpen> {
    let name_u = u16s(name);
    let mut i = from;
    while i + 1 < s.len() {
        if s[i] == '<' as u16 {
            let nstart = i + 1;
            if nstart + name_u.len() <= s.len() && eq_ci(&s[nstart..nstart + name_u.len()], name) {
                let after_name = nstart + name_u.len();
                if after_name < s.len() && s[after_name] == '>' as u16 {
                    return Some(TagOpen { tag_start: i, attrs_start: after_name, content_start: after_name + 1 });
                } else if after_name < s.len() && is_js_space(s[after_name]) {
                    let mut k = after_name;
                    while k < s.len() && s[k] != '>' as u16 {
                        k += 1;
                    }
                    if k < s.len() {
                        return Some(TagOpen { tag_start: i, attrs_start: after_name, content_start: k + 1 });
                    }
                }
            }
        }
        i += 1;
    }
    None
}

fn find_tag_close_ci(s: &[u16], name: &str, from: usize) -> Option<TagClose> {
    let name_u = u16s(name);
    let mut i = from;
    while i + 1 < s.len() {
        if s[i] == '<' as u16 && s[i + 1] == '/' as u16 {
            let nstart = i + 2;
            if nstart + name_u.len() <= s.len() && eq_ci(&s[nstart..nstart + name_u.len()], name) {
                let after = nstart + name_u.len();
                if after < s.len() && s[after] == '>' as u16 {
                    return Some(TagClose { start: i, end: after + 1 });
                }
            }
        }
        i += 1;
    }
    None
}

struct StyleMatch {
    tag_start: usize,
    content_start: usize,
    content_end: usize,
    after: usize,
}

fn find_style(t: &[u16]) -> Option<StyleMatch> {
    let name = u16s("style");
    let mut i = 0usize;
    while i + 1 < t.len() {
        if t[i] == '<' as u16 {
            let nstart = i + 1;
            if nstart + name.len() <= t.len() && eq_ci(&t[nstart..nstart + name.len()], "style") {
                let after_name = nstart + name.len();
                let content_start = if after_name < t.len() && t[after_name] == '>' as u16 {
                    Some(after_name + 1)
                } else if after_name < t.len() && is_js_space(t[after_name]) {
                    let mut k = after_name;
                    while k < t.len() && t[k] != '>' as u16 {
                        k += 1;
                    }
                    if k < t.len() { Some(k + 1) } else { None }
                } else {
                    None
                };
                if let Some(cs) = content_start {
                    let mut j = cs;
                    while j + 1 < t.len() {
                        if t[j] == '<' as u16 && t[j + 1] == '/' as u16 {
                            let cn = j + 2;
                            if cn + name.len() <= t.len() && eq_ci(&t[cn..cn + name.len()], "style") {
                                let after = cn + name.len();
                                if after < t.len() && t[after] == '>' as u16 {
                                    return Some(StyleMatch { tag_start: i, content_start: cs, content_end: j, after: after + 1 });
                                }
                            }
                        }
                        j += 1;
                    }
                }
            }
        }
        i += 1;
    }
    None
}

fn context_sunucu(attrs: &[u16]) -> bool {
    let ctx = u16s("context");
    let sunucu = u16s("sunucu");
    let mut i = 0usize;
    while i + ctx.len() <= attrs.len() {
        if &attrs[i..i + ctx.len()] == ctx.as_slice() {
            let mut j = i + ctx.len();
            while j < attrs.len() && is_js_space(attrs[j]) {
                j += 1;
            }
            if j < attrs.len() && attrs[j] == '=' as u16 {
                j += 1;
                while j < attrs.len() && is_js_space(attrs[j]) {
                    j += 1;
                }
                if j < attrs.len() && (attrs[j] == '"' as u16 || attrs[j] == '\'' as u16) {
                    j += 1;
                }
                if j + sunucu.len() <= attrs.len() && &attrs[j..j + sunucu.len()] == sunucu.as_slice() {
                    return true;
                }
            }
        }
        i += 1;
    }
    false
}

// ------------------------------------------------------------ varlık çözümleme

const ENTITIES: &[(&str, &str)] = &[
    ("amp", "&"),
    ("lt", "<"),
    ("gt", ">"),
    ("quot", "\""),
    ("apos", "'"),
    ("nbsp", "\u{00A0}"),
    ("copy", "\u{00A9}"),
];

pub fn decode_entities(s: &str) -> String {
    let u = u16s(s);
    let mut out: Vec<u16> = Vec::with_capacity(u.len());
    let mut i = 0usize;
    while i < u.len() {
        if u[i] == '&' as u16 {
            if let Some(semi) = index_of_unit(&u, ';' as u16, i + 1) {
                let ent = &u[i + 1..semi];
                if let Some(rep) = decode_entity(ent) {
                    out.extend_from_slice(&u16s(&rep));
                    i = semi + 1;
                    continue;
                }
            }
        }
        out.push(u[i]);
        i += 1;
    }
    u16_to_string(&out)
}

fn decode_entity(ent: &[u16]) -> Option<String> {
    if ent.is_empty() {
        return None;
    }
    if ent[0] == '#' as u16 {
        let (radix, digits) = if ent.len() >= 2 && (ent[1] == 'x' as u16 || ent[1] == 'X' as u16) {
            (16u32, &ent[2..])
        } else {
            (10u32, &ent[1..])
        };
        if digits.is_empty() {
            return None;
        }
        let valid = if radix == 16 {
            digits.iter().all(|&c| (0x30..=0x39).contains(&c) || (0x61..=0x66).contains(&c) || (0x41..=0x46).contains(&c))
        } else {
            digits.iter().all(|&c| (0x30..=0x39).contains(&c))
        };
        if !valid {
            return None;
        }
        let s = u16_to_string(digits);
        let cp = u32::from_str_radix(&s, radix).ok()?;
        return char::from_u32(cp).map(|c| c.to_string());
    }
    if !ent.iter().all(|&c| is_ascii_alpha(c)) {
        return None;
    }
    let name = u16_to_string(ent).to_lowercase();
    ENTITIES.iter().find(|(k, _)| *k == name).map(|(_, v)| v.to_string())
}

// ------------------------------------------------------------ arena AST

#[derive(Debug, Clone)]
pub enum AData {
    Fragment,
    Text { data: String, ws: bool },
    Expr { expr: String, at: usize },
    Html { expr: String, at: usize },
    Const { name: String, expr: String, at: usize },
    Element { name: String, attrs: Vec<Attr>, at: usize },
    Component { name: String, attrs: Vec<Attr>, at: usize },
    Slot { name: String, attrs: Vec<Attr>, at: usize },
    If { branches: Vec<usize>, else_branch: Option<usize>, at: usize },
    Branch { kind: BranchKind, cond: Option<String>, value: Option<String>, is_else: bool, at: Option<usize>, owner: usize },
    Each { expr: String, pattern: String, index: Option<String>, key: Option<String>, at: usize, body: usize, else_branch: Option<usize> },
    Await { expr: String, at: usize, pending: Option<usize>, then: Option<usize>, catch: Option<usize> },
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum BranchKind {
    Branch,
    Pending,
    Then,
    Catch,
}

#[derive(Debug, Clone)]
pub struct ANode {
    pub data: AData,
    pub children: Vec<usize>,
}

#[derive(Debug, Clone)]
pub struct Attr {
    pub name: String,
    pub value: AttrValue,
}

#[derive(Debug, Clone)]
pub enum AttrValue {
    Bool,
    Parts(Vec<AttrPart>),
}

#[derive(Debug, Clone)]
pub enum AttrPart {
    S(String),
    E { e: String, at: usize },
}

pub struct Arena {
    pub nodes: Vec<ANode>,
}

impl Arena {
    fn add(&mut self, data: AData) -> usize {
        self.nodes.push(ANode { data, children: Vec::new() });
        self.nodes.len() - 1
    }
}

/// `parseTemplate(src, dosya)` → JSON AST (JS `JSON.stringify` ile `owner` çıkarılmış hali).
pub fn parse_template_json(src: &str, dosya: Option<&str>) -> Result<Value, RibHatasi> {
    let a = parse_template_arena(src, dosya)?;
    let root = a.nodes.len() - 1; // kök son eklenen değil; kök 0
    let _ = root;
    Ok(arena_to_json(&a, 0))
}

pub fn parse_template_arena(src: &str, dosya: Option<&str>) -> Result<Arena, RibHatasi> {
    let s = u16s(src);
    let src_len = s.len();
    let mut i = 0usize;

    let mut arena = Arena { nodes: Vec::new() };
    let root = arena.add(AData::Fragment);
    let mut stack: Vec<usize> = vec![root];
    let mut text: Vec<u16> = Vec::new();

    macro_rules! fail {
        ($msg:expr, $at:expr) => {
            return Err(RibHatasi::new($msg, Some(&s), Some($at), dosya))
        };
    }

    while i < src_len {
        let c = s[i];
        if c == '<' as u16 && starts_with(&s, i, "<!--") {
            flush_text(&mut arena, &mut stack, &mut text);
            let e = index_of(&s, &u16s("-->"), i).unwrap_or(src_len);
            i = if e == src_len { src_len } else { e + 3 };
        } else if c == '<' as u16 && i + 1 < src_len && s[i + 1] == '/' as u16 {
            flush_text(&mut arena, &mut stack, &mut text);
            let at = i;
            let e = match index_of_unit(&s, '>' as u16, i) {
                Some(e) => e,
                None => fail!("Kapanmamış kapanış etiketi", at),
            };
            let name = u16_to_string(js_trim(&s[i + 2..e]));
            i = e + 1;
            let t = *stack.last().unwrap();
            let tdata = &arena.nodes[t].data;
            let ok = match tdata {
                AData::Element { name: n, .. } | AData::Component { name: n, .. } | AData::Slot { name: n, .. } => *n == name,
                _ => false,
            };
            if !ok {
                let extra = match tdata {
                    AData::Element { name: n, .. } | AData::Component { name: n, .. } | AData::Slot { name: n, .. } => format!(" (açık olan: <{}>)", n),
                    _ => String::new(),
                };
                fail!(format!("Beklenmeyen </{}>{}", name, extra), at);
            }
            stack.pop();
        } else if c == '<' as u16 && i + 1 < src_len && is_ascii_alpha(s[i + 1]) {
            flush_text(&mut arena, &mut stack, &mut text);
            parse_tag(&s, &mut i, &mut arena, &mut stack, dosya)?;
        } else if c == '{' as u16 {
            flush_text(&mut arena, &mut stack, &mut text);
            let at = i;
            i += 1;
            let raw = read_expr(&s, &mut i, dosya)?;
            let body = u16_to_string(js_trim(&raw));
            handle_block(&s, &body, &raw, at, &mut arena, &mut stack, dosya)?;
        } else {
            text.push(c);
            i += 1;
        }
    }
    flush_text(&mut arena, &mut stack, &mut text);

    if stack.len() > 1 {
        let t = *stack.last().unwrap();
        match arena.nodes[t].data.clone() {
            AData::Branch { at, .. } => {
                // what: owner type
                let owner = find_owner(&arena, &stack, t);
                let what = match owner {
                    Some(o) => match arena.nodes[o].data {
                        AData::If { .. } => "{#if}",
                        AData::Each { .. } => "{#each}",
                        AData::Await { .. } => "{#await}",
                        _ => "{#if}",
                    },
                    None => "{#if}",
                };
                let pos = at.or_else(|| owner.and_then(|o| node_at(&arena.nodes[o].data))).unwrap_or(0);
                fail!(format!("{} kapatılmamış", what), pos);
            }
            AData::Element { name, at, .. } | AData::Component { name, at, .. } | AData::Slot { name, at, .. } => {
                fail!(format!("<{}> kapatılmamış", name), at);
            }
            _ => {}
        }
    }

    Ok(arena)
}

fn node_at(d: &AData) -> Option<usize> {
    match d {
        AData::If { at, .. } => Some(*at),
        AData::Each { at, .. } => Some(*at),
        AData::Await { at, .. } => Some(*at),
        AData::Element { at, .. } => Some(*at),
        AData::Component { at, .. } => Some(*at),
        AData::Slot { at, .. } => Some(*at),
        _ => None,
    }
}

fn find_owner(arena: &Arena, _stack: &[usize], branch: usize) -> Option<usize> {
    match arena.nodes[branch].data {
        AData::Branch { owner, .. } => Some(owner),
        _ => None,
    }
}

fn flush_text(arena: &mut Arena, stack: &mut [usize], text: &mut Vec<u16>) {
    if text.is_empty() {
        return;
    }
    let all_ws = text.iter().all(|&c| is_js_space(c));
    let data = u16_to_string(text);
    let node = if all_ws {
        arena_add(arena, AData::Text { data: " ".to_string(), ws: true })
    } else {
        arena_add(arena, AData::Text { data: decode_entities(&data), ws: false })
    };
    push_child(arena, stack, node);
    text.clear();
}

fn arena_add(arena: &mut Arena, data: AData) -> usize {
    arena.nodes.push(ANode { data, children: Vec::new() });
    arena.nodes.len() - 1
}

fn push_child(arena: &mut Arena, stack: &[usize], node: usize) {
    if let Some(&top) = stack.last() {
        arena.nodes[top].children.push(node);
    }
}

fn starts_with(s: &[u16], i: usize, needle: &str) -> bool {
    let n = u16s(needle);
    i + n.len() <= s.len() && &s[i..i + n.len()] == n.as_slice()
}

fn read_expr(s: &[u16], i: &mut usize, dosya: Option<&str>) -> Result<Vec<u16>, RibHatasi> {
    let start = *i;
    let mut depth = 0i32;
    while *i < s.len() {
        let c = s[*i];
        if c == '"' as u16 || c == '\'' as u16 || c == '`' as u16 {
            skip_string(s, i, c);
            continue;
        }
        if c == '{' as u16 {
            depth += 1;
        } else if c == '}' as u16 {
            if depth == 0 {
                let e = s[start..*i].to_vec();
                *i += 1;
                return Ok(e);
            }
            depth -= 1;
        }
        *i += 1;
    }
    Err(RibHatasi::new("Kapanmamış \"{\" ifadesi", Some(s), Some(start.saturating_sub(1)), dosya))
}

fn skip_string(s: &[u16], i: &mut usize, q: u16) {
    *i += 1;
    while *i < s.len() && s[*i] != q {
        if s[*i] == '\\' as u16 {
            *i += 1;
        }
        *i += 1;
    }
    *i += 1;
}

// ------------------------------------------------------------ etiket

fn parse_tag(s: &[u16], i: &mut usize, arena: &mut Arena, stack: &mut Vec<usize>, dosya: Option<&str>) -> Result<(), RibHatasi> {
    let tag_start = *i;
    *i += 1; // <
    let name_start = *i;
    if *i < s.len() && is_ascii_alpha(s[*i]) {
        *i += 1;
        while *i < s.len() {
            let c = s[*i];
            if is_word(c) || c == ':' as u16 || c == '.' as u16 || c == '-' as u16 {
                *i += 1;
            } else {
                break;
            }
        }
    }
    let name = u16_to_string(&s[name_start..*i]);
    let mut attrs: Vec<Attr> = Vec::new();
    let mut self_close = false;
    loop {
        while *i < s.len() && is_js_space(s[*i]) {
            *i += 1;
        }
        if *i >= s.len() {
            return Err(RibHatasi::new(format!("<{}> etiketi kapanmamış", name), Some(s), Some(tag_start), dosya));
        }
        if s[*i] == '/' as u16 && *i + 1 < s.len() && s[*i + 1] == '>' as u16 {
            self_close = true;
            *i += 2;
            break;
        }
        if s[*i] == '>' as u16 {
            *i += 1;
            break;
        }
        let an_start = *i;
        while *i < s.len() {
            let c = s[*i];
            if is_js_space(c) || c == '=' as u16 || c == '>' as u16 || c == '/' as u16 || c == '"' as u16 || c == '\'' as u16 {
                break;
            }
            *i += 1;
        }
        if *i == an_start {
            return Err(RibHatasi::new(format!("<{}> içinde geçersiz öznitelik", name), Some(s), Some(*i), dosya));
        }
        let attr_name = u16_to_string(&s[an_start..*i]);
        while *i < s.len() && is_js_space(s[*i]) {
            *i += 1;
        }
        let value = if *i < s.len() && s[*i] == '=' as u16 {
            *i += 1;
            while *i < s.len() && is_js_space(s[*i]) {
                *i += 1;
            }
            parse_attr_value(s, i, dosya)?
        } else {
            AttrValue::Bool
        };
        attrs.push(Attr { name: attr_name, value });
    }

    let is_component = name.chars().next().map(|c| c.is_ascii_uppercase()).unwrap_or(false) || name.contains('.');
    let void = !is_component && name != "slot" && VOID.contains(&name.to_lowercase().as_str());

    if name == "slot" {
        let id = arena_add(arena, AData::Slot { name, attrs, at: tag_start });
        push_child(arena, stack, id);
        if !self_close {
            stack.push(id);
        }
    } else if is_component {
        let id = arena_add(arena, AData::Component { name, attrs, at: tag_start });
        push_child(arena, stack, id);
        if !self_close {
            stack.push(id);
        }
    } else {
        let id = arena_add(arena, AData::Element { name, attrs, at: tag_start });
        push_child(arena, stack, id);
        if !self_close && !void {
            stack.push(id);
        }
    }
    Ok(())
}

fn parse_attr_value(s: &[u16], i: &mut usize, dosya: Option<&str>) -> Result<AttrValue, RibHatasi> {
    let q = if *i < s.len() { s[*i] } else { 0 };
    if q == '{' as u16 {
        *i += 1;
        let at = *i;
        let e = read_expr(s, i, dosya)?;
        return Ok(AttrValue::Parts(vec![AttrPart::E { e: u16_to_string(js_trim(&e)), at }]));
    }
    let mut raw: Vec<u16>;
    let raw_start: usize;
    if q == '"' as u16 || q == '\'' as u16 {
        raw_start = *i + 1;
        let end = match index_of_unit(s, q, *i + 1) {
            Some(e) => e,
            None => return Err(RibHatasi::new("Kapanmamış öznitelik değeri", Some(s), Some(*i), dosya)),
        };
        raw = s[*i + 1..end].to_vec();
        *i = end + 1;
    } else {
        raw_start = *i;
        let rs = *i;
        let mut e = *i;
        while e < s.len() && !is_js_space(s[e]) && s[e] != '>' as u16 {
            e += 1;
        }
        raw = s[rs..e].to_vec();
        *i = e;
        if raw.last() == Some(&('/' as u16)) && *i < s.len() && s[*i] == '>' as u16 {
            raw.pop();
            *i -= 1;
        }
    }

    
    let mut parts: Vec<AttrPart> = Vec::new();
    let mut j = 0usize;
    let mut buf: Vec<u16> = Vec::new();
    while j < raw.len() {
        if raw[j] == '{' as u16 {
            let mut depth = 0i32;
            let mut k = j + 1;
            while k < raw.len() {
                if raw[k] == '{' as u16 {
                    depth += 1;
                } else if raw[k] == '}' as u16 {
                    if depth == 0 {
                        break;
                    }
                    depth -= 1;
                }
                k += 1;
            }
            if k >= raw.len() {
                return Err(RibHatasi::new("Öznitelikte kapanmamış \"{\"", Some(s), Some(raw_start + j), dosya));
            }
            if !buf.is_empty() {
                parts.push(AttrPart::S(decode_entities(&u16_to_string(&buf))));
                buf.clear();
            }
            parts.push(AttrPart::E { e: u16_to_string(js_trim(&raw[j + 1..k])), at: raw_start + j + 1 });
            j = k + 1;
        } else {
            buf.push(raw[j]);
            j += 1;
        }
    }
    if !buf.is_empty() || parts.is_empty() {
        parts.push(AttrPart::S(decode_entities(&u16_to_string(&buf))));
    }
    Ok(AttrValue::Parts(parts))
}

// ------------------------------------------------------------ bloklar

#[allow(clippy::too_many_arguments)]
fn handle_block(
    s: &[u16],
    body: &str,
    raw: &[u16],
    at: usize,
    arena: &mut Arena,
    stack: &mut Vec<usize>,
    dosya: Option<&str>,
) -> Result<(), RibHatasi> {
    macro_rules! fail {
        ($msg:expr) => {
            return Err(RibHatasi::new($msg, Some(s), Some(at), dosya))
        };
    }

    // #if
    if let Some(cond) = match_kw_arg(body, "#if") {
        let cond_trim = trim_str(cond).to_string();
        let cond_off = find_offset(raw, cond_trim.as_str());
        let branch_at = at + 1 + cond_off;
        let node = arena_add(arena, AData::If { branches: Vec::new(), else_branch: None, at });
        push_child(arena, stack, node);
        let br = arena_add(arena, AData::Branch { kind: BranchKind::Branch, cond: Some(cond_trim), value: None, is_else: false, at: Some(branch_at), owner: node });
        if let AData::If { branches, .. } = &mut arena.nodes[node].data {
            branches.push(br);
        }
        stack.push(br);
        return Ok(());
    }

    // :else if  (JS /^:else\s+if\s+([\s\S]+)$/)
    if let Some(cond) = match_else_if(body) {
        let cond_trim = trim_str(cond).to_string();
        let cond_off = find_offset(raw, cond_trim.as_str());
        let branch_at = at + 1 + cond_off;
        let t = *stack.last().unwrap();
        let valid = match arena.nodes[t].data {
            AData::Branch { kind, is_else, .. } => kind == BranchKind::Branch && !is_else && branch_owner_is(arena, t, ADataTag::If),
            _ => false,
        };
        if !valid {
            fail!("{:else if} yalnızca {#if} içinde kullanılabilir");
        }
        let owner = match arena.nodes[t].data { AData::Branch { owner, .. } => owner, _ => unreachable!() };
        stack.pop();
        let br = arena_add(arena, AData::Branch { kind: BranchKind::Branch, cond: Some(cond_trim), value: None, is_else: false, at: Some(branch_at), owner });
        if let AData::If { branches, .. } = &mut arena.nodes[owner].data {
            branches.push(br);
        }
        stack.push(br);
        return Ok(());
    }

    // :else
    if body == ":else" {
        let t = *stack.last().unwrap();
        let is_branch = matches!(arena.nodes[t].data, AData::Branch { .. });
        let already_else = match arena.nodes[t].data {
            AData::Branch { is_else, .. } => is_else,
            _ => false,
        };
        if !is_branch || already_else {
            fail!("{:else} yalnızca {#if} veya {#each} içinde kullanılabilir");
        }
        let owner = match arena.nodes[t].data { AData::Branch { owner, .. } => owner, _ => unreachable!() };
        stack.pop();
        let br = arena_add(arena, AData::Branch { kind: BranchKind::Branch, cond: None, value: None, is_else: true, at: None, owner });
        match &mut arena.nodes[owner].data {
            AData::If { else_branch, .. } => *else_branch = Some(br),
            AData::Each { else_branch, .. } => *else_branch = Some(br),
            _ => {}
        }
        stack.push(br);
        return Ok(());
    }

    // /if
    if body == "/if" {
        let t = *stack.last().unwrap();
        let ok = match arena.nodes[t].data {
            AData::Branch { kind, .. } => kind == BranchKind::Branch && branch_owner_is(arena, t, ADataTag::If),
            _ => false,
        };
        if !ok {
            fail!("Eşleşmeyen {/if}");
        }
        stack.pop();
        return Ok(());
    }

    // #each
    if let Some(rest) = match_kw(body, "#each") {
        // `([\s\S]+)\s+as\s+([\s\S]+?)`
        if let Some((expr, rest2)) = split_as(rest) {
            let expr_trim = trim_str(expr).to_string();
            let expr_off = find_offset(raw, expr_trim.as_str());
            let at2 = at + 1 + expr_off;
            let rest2 = rest2.trim_end().to_string();
            // anahtar: (...) sonunda
            let (rest_final, key) = extract_key(&rest2);
            // `^([\s\S]*?)(?:\s*,\s*([\p{L}_$][\p{L}\p{N}_$]*))?$`
            let (pattern, index) = split_index(&rest_final);
            let node = arena_add(arena, AData::Each { expr: expr_trim, pattern, index, key, at: at2, body: 0, else_branch: None });
            push_child(arena, stack, node);
            let br = arena_add(arena, AData::Branch { kind: BranchKind::Branch, cond: None, value: None, is_else: false, at: None, owner: node });
            if let AData::Each { body, .. } = &mut arena.nodes[node].data {
                *body = br;
            }
            stack.push(br);
            return Ok(());
        } else {
            fail!("{#each} içinde geçersiz desen");
        }
    }

    // /each
    if body == "/each" {
        let t = *stack.last().unwrap();
        let ok = match arena.nodes[t].data {
            AData::Branch { kind, .. } => kind == BranchKind::Branch && branch_owner_is(arena, t, ADataTag::Each),
            _ => false,
        };
        if !ok {
            fail!("Eşleşmeyen {/each}");
        }
        stack.pop();
        return Ok(());
    }

    // #await
    if let Some(rest) = match_kw(body, "#await") {
        // `([\s\S]+?)(?:\s+then(?:\s+([\s\S]+))?)?`
        let (expr_raw, then_val, has_then) = parse_await_head(rest);
        let expr_trim = trim_str(expr_raw).to_string();
        let expr_off = find_offset(raw, expr_trim.as_str());
        let at2 = at + 1 + expr_off;
        let node = arena_add(arena, AData::Await { expr: expr_trim, at: at2, pending: None, then: None, catch: None });
        push_child(arena, stack, node);
        let kind = if has_then { BranchKind::Then } else { BranchKind::Pending };
        let br = arena_add(arena, AData::Branch { kind, cond: None, value: then_val, is_else: false, at: None, owner: node });
        let field_set = match kind {
            BranchKind::Then => { if let AData::Await { then, .. } = &mut arena.nodes[node].data { *then = Some(br); } }
            _ => { if let AData::Await { pending, .. } = &mut arena.nodes[node].data { *pending = Some(br); } }
        };
        let _ = field_set;
        stack.push(br);
        return Ok(());
    }

    // :then / :catch
    if body.starts_with(":then") || body.starts_with(":catch") {
        let is_then = body.starts_with(":then");
        let kw = if is_then { ":then" } else { ":catch" };
        // `:then\s+...` — `:thenx` eşleşmez
        if body.len() > kw.len() {
            let next = body[kw.len()..].chars().next().unwrap();
            if !is_js_space_char(next) {
                // `:thenfoo` -> eşleşmez -> JS regex `(?:\s+([\s\S]+))?$` gerektirir; eşleşmezse bilinmeyen blok
                fail!(format!("Bilinmeyen blok: {{{}}}", body));
            }
        }
        let value_raw = if body.len() > kw.len() { trim_str(&body[kw.len()..]) } else { "" };
        let value = if value_raw.is_empty() { None } else { Some(value_raw.to_string()) };
        let t = *stack.last().unwrap();
        let ok = match arena.nodes[t].data {
            AData::Branch { kind, .. } => kind != BranchKind::Branch && branch_owner_is(arena, t, ADataTag::Await),
            _ => false,
        };
        if !ok {
            fail!(format!("{{:{}}} yalnızca {{#await}} içinde kullanılabilir", if is_then { "then" } else { "catch" }));
        }
        let owner = match arena.nodes[t].data { AData::Branch { owner, .. } => owner, _ => unreachable!() };
        stack.pop();
        let kind = if is_then { BranchKind::Then } else { BranchKind::Catch };
        let br = arena_add(arena, AData::Branch { kind, cond: None, value, is_else: false, at: None, owner });
        if let AData::Await { then, catch, .. } = &mut arena.nodes[owner].data {
            if is_then { *then = Some(br); } else { *catch = Some(br); }
        }
        stack.push(br);
        return Ok(());
    }

    // /await
    if body == "/await" {
        let t = *stack.last().unwrap();
        let ok = match arena.nodes[t].data {
            AData::Branch { kind, .. } => kind != BranchKind::Branch && branch_owner_is(arena, t, ADataTag::Await),
            _ => false,
        };
        if !ok {
            fail!("Eşleşmeyen {/await}");
        }
        stack.pop();
        return Ok(());
    }

    // @html
    if let Some(expr) = match_kw_arg(body, "@html") {
        let expr_trim = trim_str(expr).to_string();
        let off = find_offset(raw, expr_trim.as_str());
        let node = arena_add(arena, AData::Html { expr: expr_trim, at: at + 1 + off });
        push_child(arena, stack, node);
        return Ok(());
    }

    // @const
    if let Some(rest) = match_kw_arg(body, "@const") {
        if let Some((name, expr)) = split_const(rest) {
            let expr_trim = trim_str(expr).to_string();
            let off = find_offset(raw, name);
            let node = arena_add(arena, AData::Const { name: name.to_string(), expr: expr_trim, at: at + 1 + off });
            push_child(arena, stack, node);
            return Ok(());
        }
        fail!(format!("Bilinmeyen blok: {{{}}}", body));
    }

    // bilinmeyen blok
    if body.starts_with('#') || body.starts_with(':') || body.starts_with('/') || body.starts_with('@') {
        fail!(format!("Bilinmeyen blok: {{{}}}", body));
    }

    // ifade
    let expr_trim = trim_str(body);
    let off = find_offset(raw, expr_trim);
    let node = arena_add(arena, AData::Expr { expr: expr_trim.to_string(), at: at + 1 + off });
    push_child(arena, stack, node);
    Ok(())
}

enum ADataTag { If, Each, Await }

/// `t.owner.type` kontrolü: branch'in owner'ı.
fn branch_owner_is(arena: &Arena, branch: usize, tag: ADataTag) -> bool {
    let owner = match arena.nodes[branch].data {
        AData::Branch { owner, .. } => owner,
        _ => return false,
    };
    matches!((&arena.nodes[owner].data, tag),
        (AData::If { .. }, ADataTag::If) | (AData::Each { .. }, ADataTag::Each) | (AData::Await { .. }, ADataTag::Await))
}

fn match_kw<'a>(body: &'a str, kw: &str) -> Option<&'a str> {
    // `#if\s+...`: keyword sonra whitespace
    if let Some(rest) = body.strip_prefix(kw) {
        if rest.is_empty() {
            return None;
        }
        let first = rest.chars().next().unwrap();
        if is_js_space_char(first) {
            return Some(rest.trim_start_matches(is_js_space_char));
        }
    }
    None
}

fn match_kw_arg<'a>(body: &'a str, kw: &str) -> Option<&'a str> {
    // `#if\s+([\s\S]+)$`, `@html\s+([\s\S]+)$`
    if let Some(rest) = body.strip_prefix(kw) {
        // kw sonra en az bir whitespace olmalı
        if !rest.chars().next().map(is_js_space_char).unwrap_or(false) {
            return None;
        }
        let rest = rest.trim_start_matches(is_js_space_char);
        if rest.is_empty() {
            return None;
        }
        return Some(rest);
    }
    None
}

/// `/^@const\s+([\p{L}_$][\p{L}\p{N}_$]*)\s*=\s*([\s\S]+)$/u`
fn split_const(s: &str) -> Option<(&str, &str)> {
    let first = s.chars().next()?;
    if !(first.is_alphabetic() || first == '_' || first == '$') {
        return None;
    }
    let mut end = first.len_utf8();
    for (i, c) in s.char_indices().skip(1) {
        if c.is_alphanumeric() || c == '_' || c == '$' {
            end = i + c.len_utf8();
        } else {
            break;
        }
    }
    let name = &s[..end];
    let rest = s[end..].trim_start_matches(is_js_space_char);
    let rest = rest.strip_prefix('=')?;
    let expr = rest.trim_start_matches(is_js_space_char);
    if expr.is_empty() {
        return None;
    }
    Some((name, expr))
}

/// `/^:else\s+if\s+([\s\S]+)$/`
fn match_else_if(body: &str) -> Option<&str> {
    let rest = body.strip_prefix(":else")?;
    if !rest.chars().next().map(is_js_space_char).unwrap_or(false) {
        return None;
    }
    let rest = rest.trim_start_matches(is_js_space_char);
    let rest = rest.strip_prefix("if")?;
    if !rest.chars().next().map(is_js_space_char).unwrap_or(false) {
        return None;
    }
    let rest = rest.trim_start_matches(is_js_space_char);
    if rest.is_empty() {
        return None;
    }
    Some(rest)
}

fn split_as(s: &str) -> Option<(&str, &str)> {
    // `([\s\S]+)\s+as\s+([\s\S]+?)$` - son ` as ` (greedy first part)
    // byte-offset temelli: `as` + iki yanı whitespace; en SON eşleşmeyi al.
    let bytes_len = s.len(); let mut best: Option<(usize, usize)> = None;
    let sb = s.as_bytes();
    let mut i = 0usize;
    // `as` byte-düzeyinde ASCII; sınırlara bakıyoruz
    while i + 2 <= bytes_len {
        if &sb[i..i + 2] == b"as" {
            // i karakter sınırında mı? `as` ASCII, komşuları non-ascii olabilir.
            // JS `\s+as\s+`: sol ve sağ whitespace (Unicode). sol sınır kontrolü:
            let left_ok = if i == 0 { false } else { s[..i].chars().last().map(is_js_space_char).unwrap_or(false) };
            let right_ok = s[i + 2..].chars().next().map(is_js_space_char).unwrap_or(false);
            if left_ok && right_ok {
                // `\s+as\s+`: `as` sonrası whitespace'leri atla
                let tail = &s[i + 2..];
                let trimmed = tail.trim_start_matches(is_js_space_char);
                let rest_byte_start = i + 2 + (tail.len() - trimmed.len());
                best = Some((i, rest_byte_start));
            }
        }
        i += 1;
    }
    let (a_start, a_end) = best?;
    let expr = &s[..a_start];
    let rest = &s[a_end..];
    if expr.trim().is_empty() || rest.trim().is_empty() {
        return None;
    }
    Some((expr, rest))
}

fn extract_key(rest: &str) -> (String, Option<String>) {
    // `anahtar: (...) sonunda`
    let rest = rest.trim_end();
    if !rest.ends_with(')') {
        return (rest.to_string(), None);
    }
    let rchars: Vec<char> = rest.chars().collect();
    let mut depth = 0i32;
    let mut k = rchars.len() as i32 - 1;
    while k >= 0 {
        let ch = rchars[k as usize];
        if ch == ')' {
            depth += 1;
        } else if ch == '(' {
            depth -= 1;
            if depth == 0 {
                break;
            }
        }
        k -= 1;
    }
    if k < 0 {
        return (rest.to_string(), None);
    }
    let k = k as usize;
    let before: String = rchars[..k].iter().collect::<String>().trim_end().to_string();
    // `!/[,(]$/.test(before)` ve k > 0 ve before boş değil
    let before_ok = !before.ends_with(',') && !before.ends_with('(');
    if k > 0 && !before.is_empty() && before_ok {
        let key: String = rchars[k + 1..rchars.len() - 1].iter().collect::<String>().trim().to_string();
        return (before, Some(key));
    }
    (rest.to_string(), None)
}

fn split_index(rest: &str) -> (String, Option<String>) {
    // `^([\s\S]*?)(?:\s*,\s*([\p{L}_$][\p{L}\p{N}_$]*))?$`
    // lazy first part; optional trailing `, name`
    // find last `,` such that after it is a single identifier to end
    let chars: Vec<char> = rest.chars().collect();
    let n = chars.len();
    // try to match `,\s*IDENT\s*$`
    let mut i = n as i32 - 1;
    // skip trailing ws
    while i >= 0 && is_js_space_char(chars[i as usize]) {
        i -= 1;
    }
    // scan identifier backwards
    let id_end = (i + 1) as usize;
    let mut id_start = id_end;
    while id_start > 0 {
        let c = chars[id_start - 1];
        if is_ident_cont(c) {
            id_start -= 1;
        } else {
            break;
        }
    }
    if id_start < id_end {
        // check first char of ident is ident-start
        if is_ident_start(chars[id_start]) {
            // now skip ws before `,`
            let mut j = id_start as i32 - 1;
            while j >= 0 && is_js_space_char(chars[j as usize]) {
                j -= 1;
            }
            if j >= 0 && chars[j as usize] == ',' {
                // also need at least... `\s*,\s*`; `,` then ws then ident
                // ensure the part before comma... first group can be empty
                let pattern: String = chars[..j as usize].iter().collect();
                let index: String = chars[id_start..id_end].iter().collect();
                return (pattern.trim().to_string(), Some(index));
            }
        }
    }
    (rest.trim().to_string(), None)
}

fn is_ident_start(c: char) -> bool {
    c == '_' || c == '$' || c.is_alphabetic()
}

fn is_ident_cont(c: char) -> bool {
    c == '_' || c == '$' || c.is_alphanumeric()
}

fn parse_await_head(rest: &str) -> (&str, Option<String>, bool) {
    // `([\s\S]+?)(?:\s+then(?:\s+([\s\S]+))?)?$`
    // find ` then` keyword at top-level-ish; JS regex is non-greedy expr then optional `\s+then`.
    // We search for `\s+then(\s|$)`.
    let mut i = 0usize;
    let b = rest.as_bytes();
    while i < rest.len() {
        if rest[i..].starts_with("then") {
            let before_ok = i > 0 && is_js_space_char(rest[..i].chars().last().unwrap());
            let after = &rest[i + 4..];
            let after_ok = after.is_empty() || after.chars().next().map(is_js_space_char).unwrap_or(false);
            if before_ok && after_ok {
                let expr = &rest[..i];
                let value_raw = after.trim_start_matches(is_js_space_char);
                let value = if value_raw.trim().is_empty() { None } else { Some(value_raw.trim().to_string()) };
                // `\s+then(\s|$)` in JS checks `/\sthen(\s|$)/` on body for kind detection
                return (expr, value, true);
            }
        }
        i += 1;
        let _ = b;
    }
    (rest, None, false)
}

fn find_offset(raw: &[u16], needle: &str) -> usize {
    let n = u16s(needle);
    index_of(raw, &n, 0).unwrap_or(0)
}

// ------------------------------------------------------------ JSON çıktısı

pub fn arena_to_json(a: &Arena, id: usize) -> Value {
    let node = &a.nodes[id];
    let children = |kids: &Vec<usize>| kids.iter().map(|&k| arena_to_json(a, k)).collect::<Vec<_>>();
    match &node.data {
        AData::Fragment => json!({ "type": "Fragment", "children": children(&node.children) }),
        AData::Text { data, ws } => {
            let mut o = json!({ "type": "Text", "data": data });
            if *ws { o["ws"] = json!(true); }
            o
        }
        AData::Expr { expr, at } => json!({ "type": "Expr", "expr": expr, "at": at }),
        AData::Html { expr, at } => json!({ "type": "Html", "expr": expr, "at": at }),
        AData::Const { name, expr, at } => json!({ "type": "Const", "name": name, "expr": expr, "at": at }),
        AData::Element { name, attrs, at } => json!({ "type": "Element", "name": name, "attrs": attrs_json(attrs), "children": children(&node.children), "at": at }),
        AData::Component { name, attrs, at } => json!({ "type": "Component", "name": name, "attrs": attrs_json(attrs), "children": children(&node.children), "at": at }),
        AData::Slot { name, attrs, at } => json!({ "type": "Slot", "name": name, "attrs": attrs_json(attrs), "children": children(&node.children), "at": at }),
        AData::If { branches, else_branch, at } => {
            let mut o = json!({
                "type": "If",
                "branches": branches.iter().map(|&b| arena_to_json(a, b)).collect::<Vec<_>>(),
                "at": at
            });
            if let Some(e) = else_branch { o["else"] = arena_to_json(a, *e); }
            o
        }
        AData::Branch { kind, cond, value, is_else, at, .. } => {
            let mut o = json!({ "type": "Branch", "children": children(&node.children) });
            if let Some(c) = cond { o["cond"] = json!(c); }
            if let Some(at) = at { o["at"] = json!(at); }
            if *is_else { o["isElse"] = json!(true); }
            match kind {
                BranchKind::Branch => {}
                BranchKind::Pending => o["kind"] = json!("pending"),
                BranchKind::Then => { o["kind"] = json!("then"); o["value"] = json!(value); }
                BranchKind::Catch => { o["kind"] = json!("catch"); o["value"] = json!(value); }
            }
            o
        }
        AData::Each { expr, pattern, index, key, at, body, else_branch } => {
            let mut o = json!({
                "type": "Each", "expr": expr, "pattern": pattern, "index": index, "key": key, "at": at,
                "body": arena_to_json(a, *body)
            });
            if let Some(e) = else_branch { o["else"] = arena_to_json(a, *e); }
            o
        }
        AData::Await { expr, at, pending, then, catch } => json!({
            "type": "Await", "expr": expr, "at": at,
            "pending": pending.map(|p| arena_to_json(a, p)),
            "then": then.map(|p| arena_to_json(a, p)),
            "catch": catch.map(|p| arena_to_json(a, p))
        }),
    }
}

fn attrs_json(attrs: &[Attr]) -> Vec<Value> {
    attrs.iter().map(|a| {
        let v = match &a.value {
            AttrValue::Bool => json!(true),
            AttrValue::Parts(parts) => json!(parts.iter().map(|p| match p {
                AttrPart::S(s) => json!({ "s": s }),
                AttrPart::E { e, at } => json!({ "e": e, "at": at }),
            }).collect::<Vec<_>>()),
        };
        json!({ "name": a.name, "value": v })
    }).collect()
}







