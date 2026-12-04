#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Preset {
    None,
    Fade,
    SlideUp,
    SlideDown,
    Scale,
    Reveal,
}

impl Preset {
    pub fn parse(value: &str) -> Option<Self> {
        Some(match value {
            "none" => Self::None,
            "fade" => Self::Fade,
            "slide-up" => Self::SlideUp,
            "slide-down" => Self::SlideDown,
            "scale" => Self::Scale,
            "reveal" => Self::Reveal,
            _ => return None,
        })
    }
}

#[derive(Clone, Copy)]
pub enum Easing {
    Standard,
    Enter,
    Exit,
    Linear,
}

impl Easing {
    pub fn parse(value: &str) -> Option<Self> {
        Some(match value {
            "standard" => Self::Standard,
            "enter" => Self::Enter,
            "exit" => Self::Exit,
            "linear" => Self::Linear,
            _ => return None,
        })
    }

    pub fn css(self) -> &'static str {
        match self {
            Self::Standard => "cubic-bezier(.2, 0, 0, 1)",
            Self::Enter => "cubic-bezier(.16, 1, .3, 1)",
            Self::Exit => "cubic-bezier(.3, 0, 1, 1)",
            Self::Linear => "linear",
        }
    }
}

pub const MAX_DURATION_MS: u16 = 2000;

pub fn milliseconds(value: &str) -> Option<u16> {
    let parsed = value.parse().ok()?;
    (parsed <= MAX_DURATION_MS).then_some(parsed)
}
