//! Bileşen CSS'ini kapsamlar — `src/compiler/css.js`'in Rust karşılığı.
//! Her seçiciye `.rib-xxxx` sınıfı eklenir; `:global(...)` korunur.

fn is_space(c: char) -> bool {
    c.is_whitespace()
}

fn split_top(s: &str, sep: char) -> Vec<String> {
    let mut out = Vec::new();
    let mut depth = 0i32;
    let mut buf = String::new();
    for c in s.chars() {
        if c == '(' || c == '[' {
            depth += 1;
        } else if c == ')' || c == ']' {
            depth -= 1;
        }
        if c == sep && depth == 0 {
            out.push(std::mem::take(&mut buf));
        } else {
            buf.push(c);
        }
    }
    out.push(buf);
    out
}

fn scope_compound(comp: &str, cls: &str) -> String {
    if comp.is_empty() {
        return comp.to_string();
    }
    // /^:global\(([\s\S]*)\)$/
    if let Some(inner) = comp.strip_prefix(":global(").and_then(|r| r.strip_suffix(')')) {
        return inner.to_string();
    }
    let chars: Vec<char> = comp.chars().collect();
    let mut depth = 0i32;
    for i in 0..chars.len() {
        let c = chars[i];
        if c == '(' || c == '[' {
            depth += 1;
        } else if c == ')' || c == ']' {
            depth -= 1;
        } else if c == ':' && depth == 0 {
            let before: String = chars[..i].iter().collect();
            let after: String = chars[i..].iter().collect();
            return format!("{}.{}{}", before, cls, after);
        }
    }
    format!("{}.{}", comp, cls)
}

fn scope_selector(sel: &str, cls: &str) -> String {
    let sel = sel.trim();
    if sel.is_empty() {
        return sel.to_string();
    }
    // /^:global\(/ && endsWith(')') && no whitespace outside parens
    if sel.starts_with(":global(") && sel.ends_with(')') {
        let inner_parens_removed = remove_parens(sel);
        if !inner_parens_removed.chars().any(is_space) {
            return sel[8..sel.len() - 1].to_string();
        }
    }
    // birleştiricilere göre parçala: boşluk, >, +, ~
    let chars: Vec<char> = sel.chars().collect();
    let mut tokens: Vec<Token> = Vec::new();
    let mut depth = 0i32;
    let mut buf = String::new();
    let mut i = 0usize;
    while i < chars.len() {
        let c = chars[i];
        if c == '(' || c == '[' {
            depth += 1;
        } else if c == ')' || c == ']' {
            depth -= 1;
        }
        if depth == 0 && (is_space(c) || c == '>' || c == '+' || c == '~') {
            if !buf.is_empty() {
                tokens.push(Token::Comp(std::mem::take(&mut buf)));
            }
            let mut comb = String::new();
            while i < chars.len() && (is_space(chars[i]) || chars[i] == '>' || chars[i] == '+' || chars[i] == '~') {
                comb.push(chars[i]);
                i += 1;
            }
            i -= 1;
            let comb_trimmed = comb.trim();
            tokens.push(Token::Comb(if comb_trimmed.is_empty() { " ".to_string() } else { format!(" {} ", comb_trimmed) }));
        } else {
            buf.push(c);
        }
        i += 1;
    }
    if !buf.is_empty() {
        tokens.push(Token::Comp(buf));
    }
    let mut out = String::new();
    for t in tokens {
        match t {
            Token::Comb(c) => out.push_str(&c),
            Token::Comp(c) => out.push_str(&scope_compound(&c, cls)),
        }
    }
    out
}

enum Token {
    Comp(String),
    Comb(String),
}

fn remove_parens(s: &str) -> String {
    // `sel.replace(/\([^)]*\)/g, '')`
    let mut out = String::new();
    let chars: Vec<char> = s.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        if chars[i] == '(' {
            let mut j = i + 1;
            while j < chars.len() && chars[j] != ')' {
                j += 1;
            }
            i = if j < chars.len() { j + 1 } else { chars.len() };
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    out
}

pub fn scope_css(css: &str, cls: &str) -> String {
    // `css.replace(/\/\*[\s\S]*?\*\//g, '')`
    let css = strip_comments(css);
    let chars: Vec<char> = css.chars().collect();
    let mut i = 0usize;
    block(&chars, &mut i, cls, false)
}

fn strip_comments(css: &str) -> String {
    let mut out = String::new();
    let chars: Vec<char> = css.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        if chars[i] == '/' && i + 1 < chars.len() && chars[i + 1] == '*' {
            // find */
            let mut j = i + 2;
            while j + 1 < chars.len() && !(chars[j] == '*' && chars[j + 1] == '/') {
                j += 1;
            }
            i = if j + 1 < chars.len() { j + 2 } else { chars.len() };
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    out
}

fn find_char(chars: &[char], c: char, from: usize) -> Option<usize> {
    (from..chars.len()).find(|&i| chars[i] == c)
}

fn block(chars: &[char], i: &mut usize, cls: &str, until_close: bool) -> String {
    let mut out = String::new();
    while *i < chars.len() {
        while *i < chars.len() && is_space(chars[*i]) {
            *i += 1;
        }
        if *i >= chars.len() {
            break;
        }
        if chars[*i] == '}' {
            *i += 1;
            if until_close {
                return out;
            }
            continue;
        }
        let open = find_char(chars, '{', *i);
        let semi = find_char(chars, ';', *i);
        let open = match open {
            Some(o) => o,
            None => {
                // out += rest
                let rest: String = chars[*i..].iter().collect();
                out.push_str(&rest);
                *i = chars.len();
                break;
            }
        };
        if let Some(s) = semi {
            if s < open {
                // @import vb.
                let part: String = chars[*i..=s].iter().collect();
                out.push_str(&part);
                *i = s + 1;
                continue;
            }
        }
        let prelude: String = chars[*i..open].iter().collect::<String>().trim().to_string();
        *i = open + 1;
        if prelude.starts_with("@media") || prelude.starts_with("@supports") || prelude.starts_with("@container") || prelude.starts_with("@layer") {
            // /^@(media|supports|container|layer)/
            let inner = block(chars, i, cls, true);
            out.push_str(&format!("{}{{{}}}", prelude, inner));
        } else if prelude.starts_with('@') {
            // @keyframes, @font-face: dokunma
            let mut depth = 1i32;
            let s = *i;
            while *i < chars.len() && depth > 0 {
                if chars[*i] == '{' {
                    depth += 1;
                } else if chars[*i] == '}' {
                    depth -= 1;
                }
                *i += 1;
            }
            let body: String = chars[s..(*i).saturating_sub(1)].iter().collect();
            out.push_str(&format!("{}{{{}}}", prelude, body));
        } else {
            let close = find_char(chars, '}', *i);
            let body_end = close.unwrap_or(chars.len());
            let body: String = chars[*i..body_end].iter().collect::<String>().trim().to_string();
            *i = if close.is_some() { body_end + 1 } else { chars.len() };
            let sels = split_top(&prelude, ',').iter().map(|s| scope_selector(s, cls)).collect::<Vec<_>>().join(",");
            out.push_str(&format!("{}{{{}}}", sels, body));
        }
    }
    out
}

