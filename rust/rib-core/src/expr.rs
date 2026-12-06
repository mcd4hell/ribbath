//! Template expression compiler (Pratt parser) and zero-copy evaluator.
//!
//! Supports property paths, bracket indexing, scalar/array literals, unary ops
//! (`!`, `-`), arithmetic (`+`, `-`, `*`, `/`, `%`), comparisons (`==`, `!=`,
//! `<`, `<=`, `>`, `>=`), short-circuit boolean logic (`&&`, `||`), null
//! coalescing (`??`), ternary conditionals (`a ? b : c`), and compile-time
//! validated pure pipe filters (`value | upper`, `items | len`, etc.).

use std::borrow::Cow;
use std::collections::BTreeSet;

use serde_json::{Number, Value};

#[derive(Debug, Clone, PartialEq)]
pub enum Expr {
    Literal(Value),
    Ident(String),
    Field(Box<Expr>, String),
    Index(Box<Expr>, Box<Expr>),
    Unary(UnaryOp, Box<Expr>),
    Binary(BinaryOp, Box<Expr>, Box<Expr>),
    Coalesce(Box<Expr>, Box<Expr>),
    Ternary {
        cond: Box<Expr>,
        then_expr: Box<Expr>,
        else_expr: Box<Expr>,
    },
    Pipe {
        value: Box<Expr>,
        filter: Filter,
        args: Vec<Expr>,
    },
    Array(Vec<Expr>),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UnaryOp {
    Not,
    Neg,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BinaryOp {
    Or,
    And,
    Eq,
    Ne,
    Lt,
    Le,
    Gt,
    Ge,
    Add,
    Sub,
    Mul,
    Div,
    Rem,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Filter {
    Upper,
    Lower,
    Trim,
    Len,
    Empty,
    Abs,
    Round,
    Json,
    Default,
    Truncate,
    Join,
}

impl Filter {
    fn parse(name: &str, arg_count: usize) -> Result<Self, String> {
        let (filter, expected) = match name {
            "upper" => (Self::Upper, 0),
            "lower" => (Self::Lower, 0),
            "trim" => (Self::Trim, 0),
            "len" => (Self::Len, 0),
            "empty" => (Self::Empty, 0),
            "abs" => (Self::Abs, 0),
            "round" => (Self::Round, 0),
            "json" => (Self::Json, 0),
            "default" => (Self::Default, 1),
            "truncate" => (Self::Truncate, 1),
            "join" => (Self::Join, 1),
            other => return Err(format!("unknown template filter `{other}`")),
        };
        if arg_count != expected {
            return Err(format!(
                "filter `{name}` expects {expected} argument(s), got {arg_count}"
            ));
        }
        Ok(filter)
    }

    pub fn rust_name(self) -> &'static str {
        match self {
            Self::Upper => "upper",
            Self::Lower => "lower",
            Self::Trim => "trim",
            Self::Len => "len",
            Self::Empty => "empty",
            Self::Abs => "abs",
            Self::Round => "round",
            Self::Json => "json",
            Self::Default => "default",
            Self::Truncate => "truncate",
            Self::Join => "join",
        }
    }
}

pub trait Lookup {
    fn get(&self, key: &str) -> Option<&Value>;
}

pub fn parse_expr(source: &str) -> Result<Expr, String> {
    let mut parser = Parser::new(source);
    let expr = parser.parse_bp(0, 0)?;
    parser.skip_ws();
    if !parser.rest().is_empty() {
        return Err(format!("unexpected token near `{}`", parser.rest()));
    }
    Ok(expr)
}

pub fn is_identifier(value: &str) -> bool {
    let mut chars = value.chars();
    chars.next().is_some_and(|c| c == '_' || c.is_alphabetic())
        && chars.all(|c| c == '_' || c.is_alphanumeric())
}

pub fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(v) => *v,
        Value::String(v) => !v.is_empty(),
        Value::Number(v) => v.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Value::Array(items) => !items.is_empty(),
        Value::Object(map) => !map.is_empty(),
    }
}

impl Expr {
    /// Collect all free root identifiers referenced by this expression.
    pub fn collect_roots(&self, bound: &BTreeSet<String>, out: &mut BTreeSet<String>) {
        match self {
            Self::Literal(_) => {}
            Self::Ident(name) => {
                if !bound.contains(name) {
                    out.insert(name.clone());
                }
            }
            Self::Field(base, _) => base.collect_roots(bound, out),
            Self::Index(base, idx) => {
                base.collect_roots(bound, out);
                idx.collect_roots(bound, out);
            }
            Self::Unary(_, inner) => inner.collect_roots(bound, out),
            Self::Binary(_, left, right) | Self::Coalesce(left, right) => {
                left.collect_roots(bound, out);
                right.collect_roots(bound, out);
            }
            Self::Ternary {
                cond,
                then_expr,
                else_expr,
            } => {
                cond.collect_roots(bound, out);
                then_expr.collect_roots(bound, out);
                else_expr.collect_roots(bound, out);
            }
            Self::Pipe { value, args, .. } => {
                value.collect_roots(bound, out);
                for arg in args {
                    arg.collect_roots(bound, out);
                }
            }
            Self::Array(items) => {
                for item in items {
                    item.collect_roots(bound, out);
                }
            }
        }
    }

    /// Evaluate the expression against a lookup context, borrowing without
    /// allocation whenever possible (simple paths, literals, short-circuit).
    pub fn eval<'a, L: Lookup>(&'a self, ctx: &'a L) -> Cow<'a, Value> {
        static NULL: Value = Value::Null;
        match self {
            Self::Literal(v) => Cow::Borrowed(v),
            Self::Ident(name) => Cow::Borrowed(ctx.get(name).unwrap_or(&NULL)),
            Self::Field(base, field) => match base.eval(ctx) {
                Cow::Borrowed(v) => Cow::Borrowed(lookup_field(v, field).unwrap_or(&NULL)),
                Cow::Owned(v) => Cow::Owned(lookup_field(&v, field).cloned().unwrap_or(Value::Null)),
            },
            Self::Index(base, idx) => {
                let key = idx.eval(ctx);
                match base.eval(ctx) {
                    Cow::Borrowed(v) => Cow::Borrowed(lookup_index(v, key.as_ref()).unwrap_or(&NULL)),
                    Cow::Owned(v) => {
                        Cow::Owned(lookup_index(&v, key.as_ref()).cloned().unwrap_or(Value::Null))
                    }
                }
            }
            Self::Unary(UnaryOp::Not, inner) => Cow::Owned(Value::Bool(!truthy(&inner.eval(ctx)))),
            Self::Unary(UnaryOp::Neg, inner) => {
                let v = inner.eval(ctx);
                if let Some(i) = v.as_i64() {
                    Cow::Owned(Value::from(i.saturating_neg()))
                } else if let Some(f) = v.as_f64() {
                    Cow::Owned(number_from_f64(-f))
                } else {
                    Cow::Borrowed(&NULL)
                }
            }
            Self::Coalesce(left, right) => {
                let l = left.eval(ctx);
                if !l.is_null() {
                    l
                } else {
                    right.eval(ctx)
                }
            }
            Self::Ternary {
                cond,
                then_expr,
                else_expr,
            } => {
                if truthy(&cond.eval(ctx)) {
                    then_expr.eval(ctx)
                } else {
                    else_expr.eval(ctx)
                }
            }
            Self::Binary(BinaryOp::And, left, right) => {
                let l = left.eval(ctx);
                if !truthy(&l) {
                    l
                } else {
                    right.eval(ctx)
                }
            }
            Self::Binary(BinaryOp::Or, left, right) => {
                let l = left.eval(ctx);
                if truthy(&l) {
                    l
                } else {
                    right.eval(ctx)
                }
            }
            Self::Binary(op, left, right) => {
                let l = left.eval(ctx);
                let r = right.eval(ctx);
                Cow::Owned(eval_binary(*op, &l, &r))
            }
            Self::Pipe {
                value,
                filter,
                args,
            } => {
                let v = value.eval(ctx);
                let evaluated_args: Vec<Cow<'_, Value>> =
                    args.iter().map(|arg| arg.eval(ctx)).collect();
                Cow::Owned(eval_filter(*filter, &v, &evaluated_args))
            }
            Self::Array(items) => Cow::Owned(Value::Array(
                items.iter().map(|e| e.eval(ctx).into_owned()).collect(),
            )),
        }
    }
}

fn lookup_field<'a>(value: &'a Value, field: &str) -> Option<&'a Value> {
    match value {
        Value::Object(map) => map.get(field),
        Value::Array(items) => field.parse::<usize>().ok().and_then(|i| items.get(i)),
        _ => None,
    }
}

fn lookup_index<'a>(value: &'a Value, key: &Value) -> Option<&'a Value> {
    match (value, key) {
        (Value::Array(items), Value::Number(n)) => n.as_u64().and_then(|i| items.get(i as usize)),
        (Value::Object(map), Value::String(k)) => map.get(k),
        (Value::Object(map), Value::Number(n)) => map.get(&n.to_string()),
        _ => None,
    }
}

fn number_from_f64(n: f64) -> Value {
    if n.is_finite() {
        if n.fract() == 0.0 && n >= i64::MIN as f64 && n <= i64::MAX as f64 {
            Value::from(n as i64)
        } else {
            Number::from_f64(n).map_or(Value::Null, Value::Number)
        }
    } else {
        Value::Null
    }
}

fn eval_binary(op: BinaryOp, left: &Value, right: &Value) -> Value {
    match op {
        BinaryOp::Eq => Value::Bool(values_equal(left, right)),
        BinaryOp::Ne => Value::Bool(!values_equal(left, right)),
        BinaryOp::Lt | BinaryOp::Le | BinaryOp::Gt | BinaryOp::Ge => {
            let ord = match (left.as_f64(), right.as_f64()) {
                (Some(a), Some(b)) => a.partial_cmp(&b),
                _ => match (left.as_str(), right.as_str()) {
                    (Some(a), Some(b)) => Some(a.cmp(b)),
                    _ => None,
                },
            };
            let result = match (op, ord) {
                (BinaryOp::Lt, Some(o)) => o.is_lt(),
                (BinaryOp::Le, Some(o)) => o.is_le(),
                (BinaryOp::Gt, Some(o)) => o.is_gt(),
                (BinaryOp::Ge, Some(o)) => o.is_ge(),
                _ => false,
            };
            Value::Bool(result)
        }
        BinaryOp::Add => match (left, right) {
            (Value::Number(a), Value::Number(b)) => {
                if let (Some(x), Some(y)) = (a.as_i64(), b.as_i64()) {
                    Value::from(x.saturating_add(y))
                } else {
                    number_from_f64(a.as_f64().unwrap_or(0.0) + b.as_f64().unwrap_or(0.0))
                }
            }
            (Value::String(a), Value::String(b)) => Value::String(format!("{a}{b}")),
            (Value::String(a), other) => Value::String(format!("{a}{}", value_to_plain_string(other))),
            (other, Value::String(b)) => Value::String(format!("{}{b}", value_to_plain_string(other))),
            _ => Value::Null,
        },
        BinaryOp::Sub => numeric_op(left, right, i64::saturating_sub, |a, b| a - b),
        BinaryOp::Mul => numeric_op(left, right, i64::saturating_mul, |a, b| a * b),
        BinaryOp::Div => {
            if let (Some(a), Some(b)) = (left.as_f64(), right.as_f64()) {
                if b == 0.0 {
                    Value::Null
                } else {
                    number_from_f64(a / b)
                }
            } else {
                Value::Null
            }
        }
        BinaryOp::Rem => {
            if let (Some(a), Some(b)) = (left.as_i64(), right.as_i64()) {
                b.ne(&0).then(|| a.checked_rem(b)).flatten().map_or(Value::Null, Value::from)
            } else if let (Some(a), Some(b)) = (left.as_f64(), right.as_f64()) {
                if b == 0.0 {
                    Value::Null
                } else {
                    number_from_f64(a % b)
                }
            } else {
                Value::Null
            }
        }
        BinaryOp::And | BinaryOp::Or => unreachable!("handled with short-circuiting"),
    }
}

fn values_equal(left: &Value, right: &Value) -> bool {
    if let (Some(a), Some(b)) = (left.as_f64(), right.as_f64()) {
        a == b
    } else {
        left == right
    }
}

fn numeric_op(
    left: &Value,
    right: &Value,
    int_op: fn(i64, i64) -> i64,
    float_op: fn(f64, f64) -> f64,
) -> Value {
    if let (Some(a), Some(b)) = (left.as_i64(), right.as_i64()) {
        Value::from(int_op(a, b))
    } else if let (Some(a), Some(b)) = (left.as_f64(), right.as_f64()) {
        number_from_f64(float_op(a, b))
    } else {
        Value::Null
    }
}

fn value_to_plain_string(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

fn eval_filter(filter: Filter, value: &Value, args: &[Cow<'_, Value>]) -> Value {
    match filter {
        Filter::Upper => Value::String(value_to_plain_string(value).to_uppercase()),
        Filter::Lower => Value::String(value_to_plain_string(value).to_lowercase()),
        Filter::Trim => Value::String(value_to_plain_string(value).trim().to_owned()),
        Filter::Len => {
            let n = match value {
                Value::String(s) => s.chars().count(),
                Value::Array(a) => a.len(),
                Value::Object(m) => m.len(),
                _ => 0,
            };
            Value::from(n as u64)
        }
        Filter::Empty => Value::Bool(!truthy(value)),
        Filter::Abs => {
            if let Some(i) = value.as_i64() {
                Value::from(i.saturating_abs())
            } else if let Some(f) = value.as_f64() {
                number_from_f64(f.abs())
            } else {
                Value::Null
            }
        }
        Filter::Round => value
            .as_f64()
            .map_or(Value::Null, |f| number_from_f64(f.round())),
        Filter::Json => Value::String(serde_json::to_string(value).unwrap_or_default()),
        Filter::Default => {
            if value.is_null() || matches!(value, Value::String(s) if s.is_empty()) {
                args.first().map(|a| a.as_ref().clone()).unwrap_or(Value::Null)
            } else {
                value.clone()
            }
        }
        Filter::Truncate => {
            let limit = args
                .first()
                .and_then(|a| a.as_u64())
                .unwrap_or(0) as usize;
            let text = value_to_plain_string(value);
            if text.chars().count() <= limit {
                Value::String(text)
            } else {
                let mut truncated: String = text.chars().take(limit).collect();
                truncated.push('…');
                Value::String(truncated)
            }
        }
        Filter::Join => {
            let sep = args
                .first()
                .map(|a| value_to_plain_string(a))
                .unwrap_or_default();
            match value {
                Value::Array(items) => Value::String(
                    items
                        .iter()
                        .map(value_to_plain_string)
                        .collect::<Vec<_>>()
                        .join(&sep),
                ),
                other => Value::String(value_to_plain_string(other)),
            }
        }
    }
}

const MAX_DEPTH: usize = 64;

struct Parser<'a> {
    src: &'a str,
    pos: usize,
}

impl<'a> Parser<'a> {
    fn new(src: &'a str) -> Self {
        Self { src, pos: 0 }
    }

    fn rest(&self) -> &'a str {
        &self.src[self.pos..]
    }

    fn skip_ws(&mut self) {
        while let Some(c) = self.rest().chars().next() {
            if c.is_whitespace() {
                self.pos += c.len_utf8();
            } else {
                break;
            }
        }
    }

    fn starts_with(&self, s: &str) -> bool {
        self.rest().starts_with(s)
    }

    fn consume(&mut self, s: &str) -> bool {
        if self.rest().starts_with(s) {
            self.pos += s.len();
            true
        } else {
            false
        }
    }

    fn parse_bp(&mut self, min_bp: u8, depth: usize) -> Result<Expr, String> {
        if depth >= MAX_DEPTH {
            return Err("expression nested too deeply".into());
        }
        let mut lhs = self.parse_prefix(depth)?;

        loop {
            self.skip_ws();
            let rest = self.rest();
            if rest.is_empty() {
                break;
            }

            // Postfix: `.field` and `[index]`
            if rest.starts_with('.') {
                self.pos += 1;
                self.skip_ws();
                let field = self.parse_field_name()?;
                lhs = Expr::Field(Box::new(lhs), field);
                continue;
            }
            if rest.starts_with('[') {
                self.pos += 1;
                let index = self.parse_bp(0, depth + 1)?;
                self.skip_ws();
                if !self.consume("]") {
                    return Err("expected `]` after index expression".into());
                }
                lhs = Expr::Index(Box::new(lhs), Box::new(index));
                continue;
            }

            // Pipe filter: `| filter` or `| filter(arg1, ...)` (not `||`)
            if rest.starts_with('|') && !rest.starts_with("||") {
                if 17 < min_bp {
                    break;
                }
                self.pos += 1;
                self.skip_ws();
                let name = self.parse_ident()?;
                self.skip_ws();
                let mut args = Vec::new();
                if self.consume("(") {
                    self.skip_ws();
                    if !self.starts_with(")") {
                        loop {
                            args.push(self.parse_bp(0, depth + 1)?);
                            self.skip_ws();
                            if !self.consume(",") {
                                break;
                            }
                        }
                    }
                    if !self.consume(")") {
                        return Err("expected `)` after filter arguments".into());
                    }
                }
                let filter = Filter::parse(&name, args.len())?;
                lhs = Expr::Pipe {
                    value: Box::new(lhs),
                    filter,
                    args,
                };
                continue;
            }

            // Ternary: `cond ? then : else` (right-associative, bp 2/1)
            if rest.starts_with('?') && !rest.starts_with("??") {
                if 2 < min_bp {
                    break;
                }
                self.pos += 1;
                let then_expr = self.parse_bp(0, depth + 1)?;
                self.skip_ws();
                if !self.consume(":") {
                    return Err("expected `:` in ternary expression".into());
                }
                let else_expr = self.parse_bp(1, depth + 1)?;
                lhs = Expr::Ternary {
                    cond: Box::new(lhs),
                    then_expr: Box::new(then_expr),
                    else_expr: Box::new(else_expr),
                };
                continue;
            }

            // Null-coalescing: `??`
            if rest.starts_with("??") {
                if 4 < min_bp {
                    break;
                }
                self.pos += 2;
                let rhs = self.parse_bp(5, depth + 1)?;
                lhs = Expr::Coalesce(Box::new(lhs), Box::new(rhs));
                continue;
            }

            // Binary operators
            if let Some((sym, op, l_bp, r_bp)) = peek_binary(rest) {
                if l_bp < min_bp {
                    break;
                }
                self.pos += sym.len();
                let rhs = self.parse_bp(r_bp, depth + 1)?;
                lhs = Expr::Binary(op, Box::new(lhs), Box::new(rhs));
                continue;
            }

            break;
        }

        Ok(lhs)
    }

    fn parse_prefix(&mut self, depth: usize) -> Result<Expr, String> {
        self.skip_ws();
        let rest = self.rest();
        if rest.is_empty() {
            return Err("expected an expression".into());
        }

        if rest.starts_with('!') {
            self.pos += 1;
            let inner = self.parse_bp(19, depth + 1)?;
            return Ok(Expr::Unary(UnaryOp::Not, Box::new(inner)));
        }
        if rest.starts_with('-') && !rest[1..].starts_with(|c: char| c.is_ascii_digit()) {
            self.pos += 1;
            let inner = self.parse_bp(19, depth + 1)?;
            return Ok(Expr::Unary(UnaryOp::Neg, Box::new(inner)));
        }
        if rest.starts_with('(') {
            self.pos += 1;
            let inner = self.parse_bp(0, depth + 1)?;
            self.skip_ws();
            if !self.consume(")") {
                return Err("expected `)`".into());
            }
            return Ok(inner);
        }
        if rest.starts_with('[') {
            self.pos += 1;
            let mut items = Vec::new();
            self.skip_ws();
            if !self.starts_with("]") {
                loop {
                    items.push(self.parse_bp(0, depth + 1)?);
                    self.skip_ws();
                    if !self.consume(",") {
                        break;
                    }
                    self.skip_ws();
                    if self.starts_with("]") {
                        break;
                    }
                }
            }
            if !self.consume("]") {
                return Err("expected `]` in array literal".into());
            }
            return Ok(Expr::Array(items));
        }
        if rest.starts_with('"') || rest.starts_with('\'') {
            return self.parse_string().map(|s| Expr::Literal(Value::String(s)));
        }
        if rest.starts_with(|c: char| c.is_ascii_digit())
            || (rest.starts_with('-') && rest[1..].starts_with(|c: char| c.is_ascii_digit()))
        {
            return self.parse_number().map(Expr::Literal);
        }

        let ident = self.parse_ident()?;
        match ident.as_str() {
            "true" => Ok(Expr::Literal(Value::Bool(true))),
            "false" => Ok(Expr::Literal(Value::Bool(false))),
            "null" => Ok(Expr::Literal(Value::Null)),
            _ => Ok(Expr::Ident(ident)),
        }
    }

    fn parse_string(&mut self) -> Result<String, String> {
        let quote = self.rest().chars().next().unwrap();
        self.pos += 1;
        let mut out = String::new();
        let mut chars = self.rest().char_indices();
        while let Some((idx, c)) = chars.next() {
            if c == quote {
                self.pos += idx + c.len_utf8();
                return Ok(out);
            }
            if c == '\\' {
                let Some((_, escaped)) = chars.next() else {
                    return Err("unterminated escape sequence in string literal".into());
                };
                match escaped {
                    'n' => out.push('\n'),
                    'r' => out.push('\r'),
                    't' => out.push('\t'),
                    '\\' => out.push('\\'),
                    '"' => out.push('"'),
                    '\'' => out.push('\''),
                    other => out.push(other),
                }
            } else {
                out.push(c);
            }
        }
        Err("unterminated string literal".into())
    }

    fn parse_number(&mut self) -> Result<Value, String> {
        let rest = self.rest();
        let mut end = 0usize;
        let bytes = rest.as_bytes();
        if bytes.first() == Some(&b'-') {
            end += 1;
        }
        while end < bytes.len() && bytes[end].is_ascii_digit() {
            end += 1;
        }
        let mut is_float = false;
        if end + 1 < bytes.len() && bytes[end] == b'.' && bytes[end + 1].is_ascii_digit() {
            is_float = true;
            end += 1;
            while end < bytes.len() && bytes[end].is_ascii_digit() {
                end += 1;
            }
        }
        let slice = &rest[..end];
        self.pos += end;
        if is_float {
            let f: f64 = slice
                .parse()
                .map_err(|_| format!("invalid floating-point literal `{slice}`"))?;
            Ok(number_from_f64(f))
        } else {
            let i: i64 = slice
                .parse()
                .map_err(|_| format!("invalid integer literal `{slice}`"))?;
            Ok(Value::from(i))
        }
    }

    fn parse_ident(&mut self) -> Result<String, String> {
        let rest = self.rest();
        let mut end = 0usize;
        for (idx, c) in rest.char_indices() {
            let ok = if idx == 0 {
                c == '_' || c.is_alphabetic()
            } else {
                c == '_' || c.is_alphanumeric()
            };
            if ok {
                end = idx + c.len_utf8();
            } else {
                break;
            }
        }
        if end == 0 {
            return Err(format!("expected an identifier near `{rest}`"));
        }
        let name = rest[..end].to_owned();
        self.pos += end;
        Ok(name)
    }

    fn parse_field_name(&mut self) -> Result<String, String> {
        let rest = self.rest();
        if rest.starts_with(|c: char| c.is_ascii_digit()) {
            let end = rest
                .find(|c: char| !c.is_ascii_digit())
                .unwrap_or(rest.len());
            let name = rest[..end].to_owned();
            self.pos += end;
            return Ok(name);
        }
        self.parse_ident()
    }
}

fn peek_binary(rest: &str) -> Option<(&'static str, BinaryOp, u8, u8)> {
    // Ordered longest-first so `<=`, `==`, `&&`, `||` match before single chars.
    const OPS: &[(&str, BinaryOp, u8, u8)] = &[
        ("||", BinaryOp::Or, 6, 7),
        ("&&", BinaryOp::And, 8, 9),
        ("==", BinaryOp::Eq, 10, 11),
        ("!=", BinaryOp::Ne, 10, 11),
        ("<=", BinaryOp::Le, 12, 13),
        (">=", BinaryOp::Ge, 12, 13),
        ("<", BinaryOp::Lt, 12, 13),
        (">", BinaryOp::Gt, 12, 13),
        ("+", BinaryOp::Add, 14, 15),
        ("-", BinaryOp::Sub, 14, 15),
        ("*", BinaryOp::Mul, 16, 17),
        ("/", BinaryOp::Div, 16, 17),
        ("%", BinaryOp::Rem, 16, 17),
    ];
    for &(sym, op, l_bp, r_bp) in OPS {
        if rest.starts_with(sym) {
            return Some((sym, op, l_bp, r_bp));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct JsonCtx(Value);
    impl Lookup for JsonCtx {
        fn get(&self, key: &str) -> Option<&Value> {
            self.0.get(key)
        }
    }

    #[test]
    fn evaluates_precedence_logic_coalesce_ternary_and_filters() {
        let ctx = JsonCtx(json!({
            "price": 15,
            "qty": 3,
            "user": { "name": "  Ada  ", "role": "admin", "bio": null },
            "tags": ["rust", "wasm", "ssr"]
        }));

        assert_eq!(parse_expr("price * qty + 5 == 50").unwrap().eval(&ctx).as_ref(), &json!(true));
        assert_eq!(
            parse_expr("user.role == 'admin' && tags | len >= 3")
                .unwrap()
                .eval(&ctx)
                .as_ref(),
            &json!(true)
        );
        assert_eq!(
            parse_expr("user.bio ?? 'No bio'").unwrap().eval(&ctx).as_ref(),
            &json!("No bio")
        );
        assert_eq!(
            parse_expr("user.name | trim | upper").unwrap().eval(&ctx).as_ref(),
            &json!("ADA")
        );
        assert_eq!(
            parse_expr("tags | join(', ')").unwrap().eval(&ctx).as_ref(),
            &json!("rust, wasm, ssr")
        );
        assert_eq!(
            parse_expr("tags[1]").unwrap().eval(&ctx).as_ref(),
            &json!("wasm")
        );
        assert_eq!(
            parse_expr("price > 10 ? 'expensive' : 'cheap'")
                .unwrap()
                .eval(&ctx)
                .as_ref(),
            &json!("expensive")
        );
        assert!(parse_expr("user.name | unknown_filter").is_err());
    }
}
