//! Fast-path SWAR (SIMD Within A Register) HTML escaper.
//!
//! Scans 8 bytes per iteration using bitwise byte-search masks (`u64`) without
//! `unsafe`. All 5 HTML-significant characters (`&`, `<`, `>`, `"`, `'`) are
//! ASCII (`< 0x80`), so slicing the UTF-8 `&str` at any match offset is always
//! valid UTF-8 and copies clean spans with bulk `memcpy`.

#[inline(always)]
const fn has_zero_byte(x: u64) -> bool {
    (x.wrapping_sub(0x0101_0101_0101_0101) & !x & 0x8080_8080_8080_8080) != 0
}

#[inline(always)]
const fn has_byte(word: u64, byte: u8) -> bool {
    has_zero_byte(word ^ u64::from_ne_bytes([byte; 8]))
}

#[inline(always)]
const fn word_needs_escape(word: u64) -> bool {
    has_byte(word, b'&')
        || has_byte(word, b'<')
        || has_byte(word, b'>')
        || has_byte(word, b'"')
        || has_byte(word, b'\'')
}

#[inline(always)]
fn replacement(byte: u8) -> Option<&'static str> {
    match byte {
        b'&' => Some("&amp;"),
        b'<' => Some("&lt;"),
        b'>' => Some("&gt;"),
        b'"' => Some("&quot;"),
        b'\'' => Some("&#39;"),
        _ => None,
    }
}

/// Escape HTML special characters into `output` using an 8-byte SWAR scan.
/// Strings without special characters are copied in a single `push_str`.
pub fn escape_html(value: &str, output: &mut String) {
    let bytes = value.as_bytes();
    let len = bytes.len();
    let mut last = 0usize;
    let mut i = 0usize;

    while i + 8 <= len {
        let chunk: [u8; 8] = bytes[i..i + 8].try_into().unwrap();
        let word = u64::from_ne_bytes(chunk);
        if word_needs_escape(word) {
            let end = i + 8;
            while i < end {
                if let Some(escaped) = replacement(bytes[i]) {
                    if last < i {
                        output.push_str(&value[last..i]);
                    }
                    output.push_str(escaped);
                    last = i + 1;
                }
                i += 1;
            }
        } else {
            i += 8;
        }
    }

    while i < len {
        if let Some(escaped) = replacement(bytes[i]) {
            if last < i {
                output.push_str(&value[last..i]);
            }
            output.push_str(escaped);
            last = i + 1;
        }
        i += 1;
    }

    if last < len {
        output.push_str(&value[last..]);
    }
}

/// Escape HTML special characters directly into a UTF-8 byte buffer.
pub fn escape_html_bytes(value: &str, output: &mut Vec<u8>) {
    let bytes = value.as_bytes();
    let len = bytes.len();
    let mut last = 0usize;
    let mut i = 0usize;

    while i + 8 <= len {
        let chunk: [u8; 8] = bytes[i..i + 8].try_into().unwrap();
        let word = u64::from_ne_bytes(chunk);
        if word_needs_escape(word) {
            let end = i + 8;
            while i < end {
                if let Some(escaped) = replacement(bytes[i]) {
                    if last < i {
                        output.extend_from_slice(&bytes[last..i]);
                    }
                    output.extend_from_slice(escaped.as_bytes());
                    last = i + 1;
                }
                i += 1;
            }
        } else {
            i += 8;
        }
    }

    while i < len {
        if let Some(escaped) = replacement(bytes[i]) {
            if last < i {
                output.extend_from_slice(&bytes[last..i]);
            }
            output.extend_from_slice(escaped.as_bytes());
            last = i + 1;
        }
        i += 1;
    }

    if last < len {
        output.extend_from_slice(&bytes[last..]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fast_path_clean_ascii_and_utf8() {
        let mut out = String::new();
        escape_html("Merhaba İstanbul 1234567890 cleanly escaped!", &mut out);
        assert_eq!(out, "Merhaba İstanbul 1234567890 cleanly escaped!");
    }

    #[test]
    fn escapes_across_word_boundaries_and_tail() {
        let input = "0123456&8901234<6789012>4567890\"234567'9<";
        let mut out = String::new();
        escape_html(input, &mut out);
        assert_eq!(
            out,
            "0123456&amp;8901234&lt;6789012&gt;4567890&quot;234567&#39;9&lt;"
        );

        let mut bytes = Vec::new();
        escape_html_bytes(input, &mut bytes);
        assert_eq!(String::from_utf8(bytes).unwrap(), out);
    }
}
