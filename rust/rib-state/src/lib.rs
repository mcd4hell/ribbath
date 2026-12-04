//! The reactive program shared by the Rust compiler and the browser runtime.

use std::fmt::Write;

pub mod motion;

pub const MAX_VARIABLES: usize = u32::BITS as usize;

#[derive(Default, Debug)]
pub struct Plan {
    pub initial: Vec<i32>,
    pub actions: Vec<Action>,
    pub bindings: Vec<Binding>,
}

#[derive(Debug)]
pub struct Action(pub u8, pub Expression);

impl Action {
    /// Return the bit corresponding to the updated value, or zero on a no-op.
    pub fn apply(&self, state: &mut [i32]) -> u32 {
        let Some(new) = self.1.evaluate(state) else {
            return 0;
        };
        let Some(value) = state.get_mut(self.0 as usize) else {
            return 0;
        };
        if *value == new {
            return 0;
        }
        *value = new;
        1_u32.checked_shl(self.0.into()).unwrap_or(0)
    }
}

#[derive(Debug)]
pub struct Binding(pub Target, pub Expression);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Target {
    Text,
    Disabled,
    Visible,
    Expanded,
}

impl Target {
    pub fn marker(self) -> &'static str {
        match self {
            Self::Text => "data-rib-text",
            Self::Disabled => "data-rib-disabled",
            Self::Visible => "data-rib-visible",
            Self::Expanded => "data-rib-expanded",
        }
    }
}

/// A compiled stack program and the state variables it reads.
#[derive(Debug)]
pub struct Expression(u32, Vec<Instruction>);

#[derive(Debug, Clone, Copy)]
enum Instruction {
    Number(i32),
    Variable(u8),
    Add,
    Subtract,
    Multiply,
    Divide,
    Less,
    Greater,
    AtMost,
    AtLeast,
    Equal,
    Different,
    Negate,
}

impl Plan {
    /// The wire format starts with a version and three lengths. Following are
    /// initial values, actions (index and expression), and DOM bindings (target
    /// and expression). An expression is its instruction count plus opcodes.
    /// Number and Variable opcodes carry a single integer operand.
    pub fn encode(&self) -> String {
        let mut wire = format!(
            "1 {} {} {}",
            self.initial.len(),
            self.actions.len(),
            self.bindings.len()
        );
        for value in &self.initial {
            let _ = write!(wire, " {value}");
        }
        for Action(index, expression) in &self.actions {
            let _ = write!(wire, " {index}");
            expression.encode(&mut wire);
        }
        for Binding(target, expression) in &self.bindings {
            let _ = write!(wire, " {}", *target as u8);
            expression.encode(&mut wire);
        }
        wire
    }

    pub fn decode(wire: &str) -> Option<Self> {
        let mut reader = wire.split_ascii_whitespace();
        if reader.next()? != "1" {
            return None;
        }
        let slots = size(&mut reader, MAX_VARIABLES)?;
        let actions = size(&mut reader, wire.len())?;
        let bindings = size(&mut reader, wire.len())?;
        if slots == 0 {
            return None;
        }
        let initial = (0..slots)
            .map(|_| reader.next()?.parse().ok())
            .collect::<Option<Vec<_>>>()?;
        let mut plan = Self {
            initial,
            ..Self::default()
        };
        for _ in 0..actions {
            let index = size(&mut reader, slots - 1)? as u8;
            plan.actions
                .push(Action(index, Expression::decode(&mut reader, slots)?));
        }
        for _ in 0..bindings {
            let target = match reader.next()? {
                "0" => Target::Text,
                "1" => Target::Disabled,
                "2" => Target::Visible,
                "3" => Target::Expanded,
                _ => return None,
            };
            plan.bindings
                .push(Binding(target, Expression::decode(&mut reader, slots)?));
        }
        reader.next().is_none().then_some(plan)
    }
}

fn size(reader: &mut std::str::SplitAsciiWhitespace<'_>, max: usize) -> Option<usize> {
    let number = reader.next()?.parse().ok()?;
    (number <= max).then_some(number)
}

impl Expression {
    pub fn dependencies(&self) -> u32 {
        self.0
    }

    pub fn evaluate(&self, state: &[i32]) -> Option<i32> {
        let mut stack = [0_i32; MAX_STACK];
        let mut len: usize = 0;
        for &instruction in &self.1 {
            let value = match instruction {
                Instruction::Number(number) => number,
                Instruction::Variable(index) => *state.get(index as usize)?,
                Instruction::Negate => {
                    len = len.checked_sub(1)?;
                    stack[len].saturating_neg()
                }
                other => {
                    len = len.checked_sub(2)?;
                    let (left, right) = (stack[len], stack[len + 1]);
                    match other {
                        Instruction::Add => left.saturating_add(right),
                        Instruction::Subtract => left.saturating_sub(right),
                        Instruction::Multiply => left.saturating_mul(right),
                        Instruction::Divide => left.checked_div(right)?,
                        Instruction::Less => i32::from(left < right),
                        Instruction::Greater => i32::from(left > right),
                        Instruction::AtMost => i32::from(left <= right),
                        Instruction::AtLeast => i32::from(left >= right),
                        Instruction::Equal => i32::from(left == right),
                        Instruction::Different => i32::from(left != right),
                        _ => unreachable!(),
                    }
                }
            };
            *stack.get_mut(len)? = value;
            len += 1;
        }
        (len == 1).then_some(stack[0])
    }

    fn encode(&self, out: &mut String) {
        let _ = write!(out, " {}", self.1.len());
        for instruction in &self.1 {
            use Instruction::*;
            let token = match *instruction {
                Number(value) => {
                    let _ = write!(out, " n {value}");
                    continue;
                }
                Variable(index) => {
                    let _ = write!(out, " v {index}");
                    continue;
                }
                Add => " +",
                Subtract => " -",
                Multiply => " *",
                Divide => " /",
                Less => " <",
                Greater => " >",
                AtMost => " <=",
                AtLeast => " >=",
                Equal => " ==",
                Different => " !=",
                Negate => " ~",
            };
            out.push_str(token);
        }
    }

    fn decode(reader: &mut std::str::SplitAsciiWhitespace<'_>, slots: usize) -> Option<Self> {
        let count = size(reader, MAX_INSTRUCTIONS)?;
        if count == 0 {
            return None;
        }
        let mut instructions = Vec::new();
        let mut dependencies = 0;
        for _ in 0..count {
            use Instruction::*;
            instructions.push(match reader.next()? {
                "n" => Number(reader.next()?.parse().ok()?),
                "v" => {
                    let index = size(reader, slots - 1)? as u8;
                    dependencies |= 1 << index;
                    Variable(index)
                }
                "+" => Add,
                "-" => Subtract,
                "*" => Multiply,
                "/" => Divide,
                "<" => Less,
                ">" => Greater,
                "<=" => AtMost,
                ">=" => AtLeast,
                "==" => Equal,
                "!=" => Different,
                "~" => Negate,
                _ => return None,
            });
        }
        Some(Self(dependencies, instructions))
    }
}

const MAX_STACK: usize = 64;
const MAX_INSTRUCTIONS: usize = 512;

pub fn compile(source: &str, variables: &[String]) -> Result<Expression, String> {
    if variables.len() > MAX_VARIABLES {
        return Err(format!(
            "an island supports up to {MAX_VARIABLES} state variables"
        ));
    }
    let mut parser = Parser {
        remaining: source,
        variables,
        instructions: Vec::new(),
        dependencies: 0,
    };
    parser.expression(0, 0)?;
    if !parser.remaining.trim().is_empty() {
        return Err(format!(
            "unexpected expression tail: {}",
            parser.remaining.trim()
        ));
    }
    if parser.instructions.len() > MAX_INSTRUCTIONS {
        return Err("reactive expression has too many instructions".into());
    }
    Ok(Expression(parser.dependencies, parser.instructions))
}

pub fn compile_action(source: &str, variables: &[String]) -> Result<Action, String> {
    let (target, right) = source
        .split_once('=')
        .ok_or("expected a state assignment such as count = count + 1")?;
    let index = variable_index(target.trim(), variables)?;
    Ok(Action(index, compile(right, variables)?))
}

fn variable_index(name: &str, variables: &[String]) -> Result<u8, String> {
    variables
        .iter()
        .position(|variable| variable == name)
        .and_then(|i| u8::try_from(i).ok())
        .ok_or_else(|| format!("unknown state variable {name:?}"))
}

struct Parser<'a> {
    remaining: &'a str,
    variables: &'a [String],
    instructions: Vec<Instruction>,
    dependencies: u32,
}

impl Parser<'_> {
    fn expression(&mut self, min_precedence: u8, depth: usize) -> Result<(), String> {
        if depth >= MAX_STACK - 1 {
            return Err("reactive expression nested too deeply".into());
        }
        self.atom(depth)?;
        while let Some((symbol, precedence, instruction)) = self.operator() {
            if precedence < min_precedence {
                break;
            }
            self.remaining = &self.remaining[symbol.len()..];
            self.expression(precedence + 1, depth + 1)?;
            self.instructions.push(instruction);
        }
        Ok(())
    }

    fn operator(&mut self) -> Option<(&'static str, u8, Instruction)> {
        self.remaining = self.remaining.trim_start();
        use Instruction::*;
        [
            ("<=", 1, AtMost),
            (">=", 1, AtLeast),
            ("==", 1, Equal),
            ("!=", 1, Different),
            ("<", 1, Less),
            (">", 1, Greater),
            ("+", 2, Add),
            ("-", 2, Subtract),
            ("*", 3, Multiply),
            ("/", 3, Divide),
        ]
        .into_iter()
        .find(|(symbol, _, _)| self.remaining.starts_with(symbol))
    }

    fn atom(&mut self, depth: usize) -> Result<(), String> {
        self.remaining = self.remaining.trim_start();
        if let Some(inner) = self.remaining.strip_prefix('(') {
            self.remaining = inner;
            self.expression(0, depth + 1)?;
            self.remaining = self
                .remaining
                .trim_start()
                .strip_prefix(')')
                .ok_or("expected )")?;
        } else if let Some(inner) = self.remaining.strip_prefix('-') {
            self.remaining = inner;
            self.expression(4, depth + 1)?;
            self.instructions.push(Instruction::Negate);
        } else if self.remaining.starts_with(|c: char| c.is_ascii_digit()) {
            let end = self
                .remaining
                .find(|c: char| !c.is_ascii_digit())
                .unwrap_or(self.remaining.len());
            let number = self.remaining[..end]
                .parse()
                .map_err(|_| "integer outside the supported range")?;
            self.instructions.push(Instruction::Number(number));
            self.remaining = &self.remaining[end..];
        } else {
            let end = self
                .remaining
                .find(|c: char| !c.is_alphanumeric() && c != '_')
                .unwrap_or(self.remaining.len());
            if end == 0 {
                return Err("expected a state name, integer, or parenthesized expression".into());
            }
            let index = variable_index(&self.remaining[..end], self.variables)?;
            self.dependencies |= 1 << index;
            self.instructions.push(Instruction::Variable(index));
            self.remaining = &self.remaining[end..];
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expressions_track_dependencies_and_precedence() {
        let vars = ["workers".into(), "batch".into(), "unused".into()];
        let expr = compile("(workers + 1) * batch >= 8", &vars).unwrap();
        assert_eq!(expr.dependencies(), 0b011);
        assert_eq!(expr.evaluate(&[3, 2]), Some(1));
        assert_eq!(expr.evaluate(&[2, 2]), Some(0));
        assert_eq!(expr.evaluate(&[3]), None);
        assert_eq!(
            compile("-2 + 5 * 3", &vars).unwrap().evaluate(&[]),
            Some(13)
        );
    }

    #[test]
    fn assignments_only_mark_changed_values_and_failed_math_is_a_no_op() {
        let vars = ["workers".into(), "batch".into()];
        let mut state = [3, 2];
        assert_eq!(
            compile_action("batch = batch / 0", &vars)
                .unwrap()
                .apply(&mut state),
            0
        );
        assert_eq!(
            compile_action("workers = workers", &vars)
                .unwrap()
                .apply(&mut state),
            0
        );
        assert_eq!(
            compile_action("batch = batch + workers", &vars)
                .unwrap()
                .apply(&mut state),
            0b10
        );
        assert_eq!(state, [3, 5]);
        assert!(compile_action("other = 1", &vars).is_err());
        assert!(compile("workers; batch", &vars).is_err());
    }

    #[test]
    fn browser_packet_round_trips_and_rejects_invalid_indexes() {
        let variables = ["value".to_owned()];
        let plan = Plan {
            initial: vec![3],
            actions: vec![compile_action("value = value * 2", &variables).unwrap()],
            bindings: vec![Binding(
                Target::Disabled,
                compile("value >= 6", &variables).unwrap(),
            )],
        };
        let decoded = Plan::decode(&plan.encode()).unwrap();
        let mut state = decoded.initial;
        assert_eq!(decoded.actions[0].apply(&mut state), 1);
        assert_eq!(decoded.bindings[0].1.evaluate(&state), Some(1));
        assert!(Plan::decode("1 1 1 0 5 3 1 n 1").is_none());
        assert!(Plan::decode("2 1 0 0 5").is_none());
    }
}
