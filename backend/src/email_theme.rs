use regex::Regex;
use rusqlite::types::{FromSql, FromSqlResult, ToSql, ToSqlOutput, ValueRef};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::LazyLock;

static HEX_COLOR_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"#[0-9a-fA-F]{3,8}\b"#).unwrap());

static RGB_COLOR_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"rgb\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)"#).unwrap());

static RGBA_COLOR_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"rgba\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9]*\.?[0-9]+%?)\s*\)"#)
        .unwrap()
});

static RGBA_MODERN_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"rgb\s*\(\s*(\d+)\s+(\d+)\s+(\d+)\s*/\s*([0-9]*\.?[0-9]+%?)\s*\)"#).unwrap()
});

static STYLE_TAG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?is)<style[^>]*>(.*?)</style>"#).unwrap());

static STYLE_ATTR_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)style\s*=\s*(?:"([^"]+)"|'([^']+)')"#).unwrap());

static BGCOLOR_ATTR_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)bgcolor\s*=\s*["']([^"']+)["']"#).unwrap());

static DARK_MEDIA_QUERY_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?is)@media[^{]*prefers-color-scheme\s*:\s*dark[^{]*\{(.+?\})\s*\}"#).unwrap()
});

static BODY_CSS_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)\bbody\s*\{([^}]+)\}"#).unwrap());

static CLASS_CSS_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)\.[a-zA-Z][a-zA-Z0-9_-]*\s*\{([^}]+)\}"#).unwrap());

static ELEM_CSS_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)\b(body|table|td|div)\s*(?:,\s*#\w+)?\s*\{([^}]+)\}"#).unwrap()
});

static BG_PROP_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)background(?:-color)?\s*:\s*([^;}"']+)"#).unwrap());

static BODY_TAG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"<body\b[^>]*>"#).unwrap());

static TABLE_TAG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"<table\b[^>]*>"#).unwrap());

static TD_TAG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"<td\b[^>]*>"#).unwrap());

static DIV_TAG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"<div\b[^>]*>"#).unwrap());

/// Compiled word-boundary regexes for each named CSS color, ensuring exact
/// matching so that e.g. "white" does not match inside "whitesmoke".
static NAMED_COLOR_REGEXES: LazyLock<Vec<(&'static str, Regex)>> = LazyLock::new(|| {
    NAMED_COLORS
        .iter()
        .map(|(name, _)| {
            let pattern = format!(r#"(?i)\b{name}\b"#);
            (*name, Regex::new(&pattern).unwrap())
        })
        .collect()
});

/// Named CSS colors mapped to RGB values.
type NamedColorList = Vec<(&'static str, (u8, u8, u8))>;
static NAMED_COLORS: LazyLock<NamedColorList> = LazyLock::new(|| {
    vec![
        ("black", (0, 0, 0)),
        ("white", (255, 255, 255)),
        ("red", (255, 0, 0)),
        ("green", (0, 128, 0)),
        ("blue", (0, 0, 255)),
        ("yellow", (255, 255, 0)),
        ("navy", (0, 0, 128)),
        ("gray", (128, 128, 128)),
        ("grey", (128, 128, 128)),
        ("silver", (192, 192, 192)),
        ("maroon", (128, 0, 0)),
        ("purple", (128, 0, 128)),
        ("teal", (0, 128, 128)),
        ("olive", (128, 128, 0)),
        ("aqua", (0, 255, 255)),
        ("fuchsia", (255, 0, 255)),
        ("lime", (0, 255, 0)),
        ("darkgray", (169, 169, 169)),
        ("darkgrey", (169, 169, 169)),
        ("lightgray", (211, 211, 211)),
        ("lightgrey", (211, 211, 211)),
        ("whitesmoke", (245, 245, 245)),
        ("ghostwhite", (248, 248, 255)),
        ("floralwhite", (255, 250, 240)),
        ("linen", (250, 240, 230)),
        ("cornsilk", (255, 248, 220)),
        ("gainsboro", (220, 220, 220)),
    ]
});

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
#[serde(rename_all = "snake_case")]
pub enum EmailTheme {
    Light = 0,
    Dark = 1,
    Transparent = 2,
    Adaptive = 3,
}

impl EmailTheme {
    pub fn as_i32(self) -> i32 {
        self as i32
    }
}

impl FromSql for EmailTheme {
    fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
        match value.as_i64()? {
            0 => Ok(EmailTheme::Light),
            1 => Ok(EmailTheme::Dark),
            2 => Ok(EmailTheme::Transparent),
            3 => Ok(EmailTheme::Adaptive),
            _ => Err(rusqlite::types::FromSqlError::InvalidType),
        }
    }
}

impl ToSql for EmailTheme {
    fn to_sql(&self) -> rusqlite::Result<ToSqlOutput<'_>> {
        Ok(ToSqlOutput::from(*self as i32))
    }
}

/// Detect whether an email's HTML is light, dark, transparent, or adaptive.
///
/// Detection priority:
/// 1. If the email has `@media(prefers-color-scheme:dark)` rules with dark
///    background overrides, classify as Adaptive (it handles dark mode
///    natively). Rules that only keep a light background are no such sign.
/// 2. Extract background colors from body, table, td, div elements (inline styles,
///    style tags, bgcolor attrs). Group by luminance (light vs dark). If one group
///    dominates (>= 50% of total weight), return that group's classification.
///    Repeated elements count with diminishing weight (see
///    [`classify_by_luminance_groups`]), so fifteen white tables outweigh a
///    dark footer of a few cells.
/// 3. If no backgrounds found, return Transparent.
pub fn detect_email_theme(html: &str) -> Option<EmailTheme> {
    if html.trim().is_empty() {
        return None;
    }

    let decoded = decode_quoted_printable(html);

    // Check for @media(prefers-color-scheme:dark) with background overrides.
    // These emails handle their own dark adaptation — classify as Adaptive
    // so the frontend sets color-scheme and lets the email CSS handle it.
    if has_dark_mode_media_query(&decoded) {
        return Some(EmailTheme::Adaptive);
    }

    let backgrounds = extract_background_colors(&decoded);

    if backgrounds.is_empty() {
        return Some(EmailTheme::Transparent);
    }

    classify_by_luminance_groups(&backgrounds)
}

/// Check if the HTML has a @media(prefers-color-scheme:dark) block that sets
/// a dark background, indicating the email handles dark mode natively. A block
/// whose backgrounds are all light (`body { background-color: #fff
/// !important }`, as some marketing mail has) keeps the mail light in dark
/// mode instead, so it does not count: the mail is classified by its
/// backgrounds like any other.
fn has_dark_mode_media_query(html: &str) -> bool {
    let lower = html.to_lowercase();
    DARK_MEDIA_QUERY_RE.captures_iter(&lower).any(|cap| sets_dark_background(&cap[1]))
}

/// Whether CSS rules set a background that is not a light colour: a dark
/// one, or one that cannot be told (a variable, an image). Transparent and
/// inherited values say nothing.
fn sets_dark_background(css: &str) -> bool {
    BG_PROP_RE.captures_iter(css).any(|cap| {
        let value = cap[1].replace("!important", "");
        let value = value.trim();
        if value.is_empty() || is_transparent(value) {
            return false;
        }
        let mut colors: Vec<String> = HEX_COLOR_RE.find_iter(value).map(|m| m.as_str().to_string()).collect();
        colors.extend(RGB_COLOR_RE.find_iter(value).map(|m| m.as_str().to_string()));
        colors.extend(RGBA_COLOR_RE.find_iter(value).map(|m| m.as_str().to_string()));
        colors.extend(RGBA_MODERN_RE.captures_iter(value).map(|c| format!("rgb({}, {}, {})", &c[1], &c[2], &c[3])));
        if let Some((name, _)) = NAMED_COLOR_REGEXES.iter().find(|(_, re)| re.is_match(value)) {
            colors.push(name.to_string());
        }
        colors.is_empty() || colors.iter().any(|c| calculate_luminance(&normalize_color(c)) < 0.5)
    })
}

/// Group all extracted colors into "light" and "dark" buckets by their
/// luminance, then check which bucket dominates.
///
/// Each element counts, with diminishing weight: the elements of one bucket
/// and element kind (table, td, ...) weigh `weight × (1 + ln(count))`, so a
/// newsletter of many white tables is not outweighed by a dark footer of a
/// few cells, while one repeated kind cannot grow without bound. A body
/// background is the canvas behind everything: it weighs
/// `1 + ln(1 + other elements)`, more than any single kind of element of the
/// other bucket, so a dark body with a few white buttons stays dark.
fn classify_by_luminance_groups(colors: &[BackgroundColor]) -> Option<EmailTheme> {
    let others = colors.iter().filter(|c| !c.body).count();
    let body_factor = 1.0 + (1.0 + others as f32).ln();

    // (dark, weight in hundredths) → (sum of weights, count). Body
    // backgrounds: the strongest per bucket (inline style and a <style>
    // rule for the body are the same canvas).
    let mut groups: HashMap<(bool, u32), (f32, usize)> = HashMap::new();
    let mut body = [0.0f32; 2];
    let mut has_body_background = false;
    let mut raw_total: f32 = 0.0;

    for bg in colors {
        let dark = calculate_luminance(&bg.color) < 0.5;
        raw_total += bg.element_weight;
        if bg.body {
            has_body_background = true;
            let b = &mut body[dark as usize];
            *b = b.max(bg.element_weight);
        } else {
            let key = (dark, (bg.element_weight * 100.0).round() as u32);
            let g = groups.entry(key).or_insert((0.0, 0));
            g.0 += bg.element_weight;
            g.1 += 1;
        }
    }

    let mut weight = [body[0] * body_factor, body[1] * body_factor];
    for ((dark, _), (sum, count)) in &groups {
        let mean = sum / *count as f32;
        weight[*dark as usize] += mean * (1.0 + (*count as f32).ln());
    }
    let (light_weight, dark_weight) = (weight[0], weight[1]);
    let total_weight = light_weight + dark_weight;

    if total_weight == 0.0 {
        return Some(EmailTheme::Transparent);
    }

    let light_coverage = light_weight / total_weight;
    let dark_coverage = dark_weight / total_weight;

    // Require at least 50% of weighted colors to agree
    if light_coverage >= 0.5 {
        // If the only signal is from a wrapper table/td with white background
        // and there's no body-level background, treat as transparent.
        // A lone "white" on a wrapper element is usually just a reset, not
        // intentional theming.
        if !has_body_background && is_only_white_wrapper(colors) {
            return Some(EmailTheme::Transparent);
        }
        Some(EmailTheme::Light)
    } else if dark_coverage >= 0.5 {
        // Guard against tiny accent elements being the only signal: one or
        // two small elements (buttons, a cell or two) without a body
        // background are likely an accent, not a real background.
        if raw_total <= 1.2 && colors.len() <= 2 && !has_body_background {
            Some(EmailTheme::Transparent)
        } else {
            Some(EmailTheme::Dark)
        }
    } else {
        Some(EmailTheme::Transparent)
    }
}

/// Check if all color signals are just white (#ffffff or named "white") on
/// wrapper elements (table or td) without any body-level background. This
/// usually indicates a boilerplate reset rather than intentional light theming.
fn is_only_white_wrapper(colors: &[BackgroundColor]) -> bool {
    if colors.is_empty() {
        return false;
    }
    for bg in colors {
        // If there's a body-level background, it's intentional
        if bg.body {
            return false;
        }
        // Only consider pure white as a wrapper reset
        let c = bg.color.trim().to_lowercase();
        if c != "#ffffff" && c != "white" {
            return false;
        }
    }
    true
}

fn decode_quoted_printable(html: &str) -> String {
    let mut result = html.to_string();
    result = result.replace("=3D", "=");
    result = result.replace("=3d", "=");
    result = result.replace("=20", " ");
    result = result.replace("=\r\n", "");
    result = result.replace("=\n", "");
    result
}

#[derive(Debug, Clone)]
struct BackgroundColor {
    color: String,
    element_weight: f32,
    /// The body's background (inline, attribute or a `body {}` rule).
    body: bool,
    /// Where the element (its tag) or the `<style>` rule (its closing `}`)
    /// is in the HTML: entries from one place are one element.
    origin: usize,
}

fn extract_background_colors(html: &str) -> Vec<BackgroundColor> {
    let mut colors = Vec::new();

    extract_inline_style_colors(html, &mut colors);
    extract_style_tag_colors(html, &mut colors);
    extract_bgcolor_attrs(html, &mut colors);

    // Deduplicate: the same color on the same element, from both bgcolor and
    // style attributes (or a background and background-color in one rule),
    // counts once, with the higher weight.
    deduplicate_colors(&mut colors);

    colors
}

/// Remove duplicate color entries from the same element (or `<style>`
/// rule): bgcolor="X" and style="background-color:X" on one tag, or a rule
/// matched as both `body {}` and an element rule. Distinct elements with the
/// same color all stay; they are weighed in [`classify_by_luminance_groups`].
fn deduplicate_colors(colors: &mut Vec<BackgroundColor>) {
    if colors.len() <= 1 {
        return;
    }

    let mut best: HashMap<(usize, (u8, u8, u8)), usize> = HashMap::new();
    let mut keep = vec![true; colors.len()];
    for (i, bg) in colors.iter().enumerate() {
        let key = (bg.origin, parse_color(&bg.color));
        match best.get(&key) {
            Some(&j) => {
                if bg.element_weight > colors[j].element_weight {
                    keep[j] = false;
                    best.insert(key, i);
                } else {
                    keep[i] = false;
                }
            }
            None => {
                best.insert(key, i);
            }
        }
    }
    let mut i = 0;
    colors.retain(|_| {
        i += 1;
        keep[i - 1]
    });
}

fn extract_inline_style_colors(html: &str, colors: &mut Vec<BackgroundColor>) {
    let element_weights: &[(&LazyLock<Regex>, f32)] = &[
        (&BODY_TAG_RE, 1.0),
        (&TABLE_TAG_RE, 0.8),
        (&TD_TAG_RE, 0.6),
        (&DIV_TAG_RE, 0.4),
    ];

    for (tag_re, weight) in element_weights {
        for m in tag_re.find_iter(html) {
            let tag_content = m.as_str();
            let extracted = extract_colors_from_style(tag_content);
            for ec in extracted {
                if ec.alpha < 0.1 {
                    continue;
                }
                if !is_transparent(&ec.color) {
                    let normalized = normalize_color(&ec.color);
                    if !normalized.is_empty() {
                        colors.push(BackgroundColor {
                            color: normalized,
                            element_weight: *weight * ec.alpha,
                            body: *weight >= 1.0,
                            origin: m.start(),
                        });
                    }
                }
            }
        }
    }
}

fn extract_style_tag_colors(html: &str, colors: &mut Vec<BackgroundColor>) {
    for cap in STYLE_TAG_RE.captures_iter(html) {
        let style_content = &cap[1];
        let base = cap.get(1).map_or(0, |m| m.start());

        let lower = style_content.to_lowercase();
        if !lower.contains("background") {
            continue;
        }

        // Extract from body{...} rules
        if let Some(body_cap) = BODY_CSS_RE.captures(style_content) {
            let body_styles = &body_cap[1];
            if body_styles.to_lowercase().contains("background") {
                let origin = base + body_cap.get(0).map_or(0, |m| m.end());
                extract_all_colors_from_css(body_styles, 1.0, true, origin, colors);
            }
        }

        // Extract from class rules that mention background
        for class_cap in CLASS_CSS_RE.captures_iter(style_content) {
            let class_styles = &class_cap[1];
            if class_styles.to_lowercase().contains("background") {
                let origin = base + class_cap.get(0).map_or(0, |m| m.end());
                extract_all_colors_from_css(class_styles, 0.3, false, origin, colors);
            }
        }

        // Extract from element-level rules (td{...}, table{...}, etc.)
        for elem_cap in ELEM_CSS_RE.captures_iter(style_content) {
            let tag = elem_cap[1].to_lowercase();
            let elem_styles = &elem_cap[2];
            if elem_styles.to_lowercase().contains("background") {
                let weight = match tag.as_str() {
                    "body" => 1.0,
                    "table" => 0.8,
                    "td" => 0.6,
                    "div" => 0.4,
                    _ => 0.3,
                };
                let origin = base + elem_cap.get(0).map_or(0, |m| m.end());
                extract_all_colors_from_css(elem_styles, weight, tag == "body", origin, colors);
            }
        }
    }
}

/// Extract color values only from background/background-color properties in a CSS rule body.
fn extract_all_colors_from_css(
    css: &str,
    weight: f32,
    body: bool,
    origin: usize,
    colors: &mut Vec<BackgroundColor>,
) {
    let lower = css.to_lowercase();

    // Only extract colors from background/background-color property values,
    // not from the entire CSS rule (which may contain color, border-color, etc.)
    for bg_cap in BG_PROP_RE.captures_iter(&lower) {
        let bg_value = bg_cap[1].trim();

        for hex_cap in HEX_COLOR_RE.captures_iter(bg_value) {
            let color = normalize_color(&hex_cap[0]);
            if !is_transparent(&color) && !color.is_empty() {
                colors.push(BackgroundColor {
                    color,
                    element_weight: weight,
                    body,
                    origin,
                });
            }
        }

        for rgb_cap in RGB_COLOR_RE.captures_iter(bg_value) {
            let color = format!("rgb({}, {}, {})", &rgb_cap[1], &rgb_cap[2], &rgb_cap[3]);
            if !is_transparent(&color) {
                colors.push(BackgroundColor {
                    color,
                    element_weight: weight,
                    body,
                    origin,
                });
            }
        }

        for rgba_cap in RGBA_COLOR_RE.captures_iter(bg_value) {
            let alpha = parse_alpha_str(&rgba_cap[4]);
            if alpha < 0.1 {
                continue;
            }
            let color = format!("rgb({}, {}, {})", &rgba_cap[1], &rgba_cap[2], &rgba_cap[3]);
            if !is_transparent(&color) {
                colors.push(BackgroundColor {
                    color,
                    element_weight: weight * alpha,
                    body,
                    origin,
                });
            }
        }

        for rgba_cap in RGBA_MODERN_RE.captures_iter(bg_value) {
            let alpha = parse_alpha_str(&rgba_cap[4]);
            if alpha < 0.1 {
                continue;
            }
            let color = format!("rgb({}, {}, {})", &rgba_cap[1], &rgba_cap[2], &rgba_cap[3]);
            if !is_transparent(&color) {
                colors.push(BackgroundColor {
                    color,
                    element_weight: weight * alpha,
                    body,
                    origin,
                });
            }
        }

        // Check for named colors using word-boundary matching to avoid
        // false positives (e.g. "white" matching inside "whitesmoke").
        for (name, re) in NAMED_COLOR_REGEXES.iter() {
            if re.is_match(bg_value) {
                colors.push(BackgroundColor {
                    color: name.to_string(),
                    element_weight: weight,
                    body,
                    origin,
                });
                break;
            }
        }
    }
}

fn extract_bgcolor_attrs(html: &str, colors: &mut Vec<BackgroundColor>) {
    let element_weights: &[(&LazyLock<Regex>, f32)] =
        &[(&BODY_TAG_RE, 1.0), (&TABLE_TAG_RE, 0.8), (&TD_TAG_RE, 0.6)];

    for (tag_re, weight) in element_weights {
        for m in tag_re.find_iter(html) {
            let tag_content = m.as_str();
            if let Some(cap) = BGCOLOR_ATTR_RE.captures(tag_content) {
                let color = cap[1].to_string();
                if !is_transparent(&color) {
                    let normalized = normalize_color(&color);
                    if !normalized.is_empty() {
                        colors.push(BackgroundColor {
                            color: normalized,
                            element_weight: *weight,
                            body: *weight >= 1.0,
                            origin: m.start(),
                        });
                    }
                }
            }
        }
    }
}

/// A color extracted from an inline style, with its alpha value.
struct ExtractedColor {
    color: String,
    alpha: f32,
}

fn extract_colors_from_style(tag_content: &str) -> Vec<ExtractedColor> {
    let mut colors = Vec::new();

    if let Some(cap) = STYLE_ATTR_RE.captures(tag_content) {
        let style_value = cap
            .get(1)
            .or_else(|| cap.get(2))
            .map(|m| m.as_str().to_lowercase())
            .unwrap_or_default();

        // Only extract colors from background/background-color property values,
        // not from the entire style string (which may contain border-color, color, etc.)
        for bg_cap in BG_PROP_RE.captures_iter(&style_value) {
            let bg_value = bg_cap[1].trim();

            for hex_cap in HEX_COLOR_RE.captures_iter(bg_value) {
                let raw = hex_cap[0].to_string();
                let alpha = parse_hex_alpha(&raw);
                colors.push(ExtractedColor { color: raw, alpha });
            }

            for rgb_cap in RGB_COLOR_RE.captures_iter(bg_value) {
                colors.push(ExtractedColor {
                    color: format!("rgb({}, {}, {})", &rgb_cap[1], &rgb_cap[2], &rgb_cap[3]),
                    alpha: 1.0,
                });
            }

            for rgba_cap in RGBA_COLOR_RE.captures_iter(bg_value) {
                let alpha = parse_alpha_str(&rgba_cap[4]);
                colors.push(ExtractedColor {
                    color: format!(
                        "rgb({}, {}, {})",
                        &rgba_cap[1], &rgba_cap[2], &rgba_cap[3]
                    ),
                    alpha,
                });
            }

            for rgba_cap in RGBA_MODERN_RE.captures_iter(bg_value) {
                let alpha = parse_alpha_str(&rgba_cap[4]);
                colors.push(ExtractedColor {
                    color: format!(
                        "rgb({}, {}, {})",
                        &rgba_cap[1], &rgba_cap[2], &rgba_cap[3]
                    ),
                    alpha,
                });
            }

            // Check for named colors using word-boundary matching to avoid
            // false positives (e.g. "white" matching inside "whitesmoke").
            for (name, re) in NAMED_COLOR_REGEXES.iter() {
                if re.is_match(bg_value) {
                    colors.push(ExtractedColor {
                        color: name.to_string(),
                        alpha: 1.0,
                    });
                    break;
                }
            }
        }
    }

    colors
}

/// Parse the alpha channel from an 8-digit hex color (e.g. `#rrggbbaa`).
/// Returns 1.0 for 3/6-digit hex or if parsing fails.
fn parse_hex_alpha(color: &str) -> f32 {
    let c = color.trim().to_lowercase();
    if let Some(hex) = c.strip_prefix('#') {
        if hex.len() == 8 {
            return u8::from_str_radix(&hex[6..8], 16).unwrap_or(255) as f32 / 255.0;
        }
        if hex.len() == 4 {
            let digit = u8::from_str_radix(&hex[3..4], 16).unwrap_or(15);
            return (digit * 17) as f32 / 255.0;
        }
    }
    1.0
}

/// Parse an alpha string that may be a decimal (`0.5`) or percentage (`50%`).
fn parse_alpha_str(s: &str) -> f32 {
    if let Some(pct) = s.strip_suffix('%') {
        pct.parse::<f32>().unwrap_or(100.0) / 100.0
    } else {
        s.parse::<f32>().unwrap_or(1.0)
    }
}

fn is_transparent(color: &str) -> bool {
    let c = color.to_lowercase();
    c.contains("transparent")
        || c.contains("rgba(0, 0, 0, 0)")
        || c.contains("rgba(0,0,0,0)")
        || c == "initial"
        || c == "inherit"
        || c == "none"
}

fn normalize_color(color: &str) -> String {
    let c = color.trim().to_lowercase();
    if let Some(hex) = c.strip_prefix('#') {
        match hex.len() {
            3 => {
                let mut chars = hex.chars();
                let r = chars.next().unwrap_or('0');
                let g = chars.next().unwrap_or('0');
                let b = chars.next().unwrap_or('0');
                format!("#{r}{r}{g}{g}{b}{b}")
            }
            6 => c,
            8 => {
                // 8-digit hex: strip alpha channel
                format!("#{}", &hex[0..6])
            }
            _ => c,
        }
    } else {
        c
    }
}

fn calculate_luminance(color: &str) -> f64 {
    let (r, g, b) = parse_color(color);
    (0.299 * r as f64 + 0.587 * g as f64 + 0.114 * b as f64) / 255.0
}

fn parse_color(color: &str) -> (u8, u8, u8) {
    let c = color.trim().to_lowercase();

    // Check named colors first
    for (name, rgb) in NAMED_COLORS.iter() {
        if c == *name {
            return *rgb;
        }
    }

    if let Some(hex) = c.strip_prefix('#') {
        let hex = hex.trim();
        if hex.len() >= 6 {
            return (
                u8::from_str_radix(&hex[0..2], 16).unwrap_or(255),
                u8::from_str_radix(&hex[2..4], 16).unwrap_or(255),
                u8::from_str_radix(&hex[4..6], 16).unwrap_or(255),
            );
        }
    }

    if let Some(cap) = RGB_COLOR_RE.captures(&c) {
        return (
            cap[1].parse().unwrap_or(255),
            cap[2].parse().unwrap_or(255),
            cap[3].parse().unwrap_or(255),
        );
    }

    if let Some(cap) = RGBA_COLOR_RE.captures(&c) {
        return (
            cap[1].parse().unwrap_or(255),
            cap[2].parse().unwrap_or(255),
            cap[3].parse().unwrap_or(255),
        );
    }

    // Unknown color - default to white (high luminance = light, safe fallback)
    (255, 255, 255)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_detect_dark_email_by_background() {
        let html = r#"<html><body style="background-color: #101519">Dark content</body></html>"#;
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Dark));
    }

    #[test]
    fn test_detect_light_email_by_background() {
        let html = r#"<html><body style="background-color: #ffffff">Light content</body></html>"#;
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Light));
    }

    #[test]
    fn test_detect_light_email_with_table() {
        let html = r#"<html><body><table style="background-color: #f5f8fa"><tr><td>Light</td></tr></table></body></html>"#;
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Light));
    }

    #[test]
    fn test_detect_transparent_email() {
        let html = r#"<html><body>Just text, no background</body></html>"#;
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Transparent));
    }

    #[test]
    fn test_empty_html_returns_none() {
        assert_eq!(detect_email_theme(""), None);
    }

    #[test]
    fn test_luminance_calculation() {
        assert!(calculate_luminance("#000000") < 0.1);
        assert!(calculate_luminance("#ffffff") > 0.9);
        assert!(calculate_luminance("#101519") < 0.5);
    }

    #[test]
    fn test_adaptive_media_query_detection() {
        let html = r#"<html><head><style>
            body { background: #F0EEE6; }
            @media(prefers-color-scheme:dark) {
                body { background: #1f1f1f !important; }
            }
        </style></head><body>Content</body></html>"#;
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Adaptive));
    }

    #[test]
    fn a_dark_mode_rule_that_keeps_the_background_white_is_light() {
        // Marketing mail that opts into both schemes but pins its canvas to
        // white in dark mode: a light mail, not an adaptive one.
        let html = r##"<html><head>
            <meta name="color-scheme" content="light dark">
            <meta name="supported-color-schemes" content="light dark">
            <style type="text/css">
                .email-bg { background-color: #FFFFFF; }
                @media (prefers-color-scheme: dark) { body, .email-bg { background-color: #FFFFFF !important; } }
            </style>
            <style type="text/css">.hide { background-color: transparent !important; }</style>
            </head><body style="margin:0">
            <table class="email-bg" width="100%" bgcolor="#D1D1D1" style="background-color: #D1D1D1">
              <tr><td>
                <table width="600" bgcolor="#FFFFFF" style="background-color: #FFFFFF">
                  <tr><td style="background-color: rgb(255, 255, 255)">Headline</td></tr>
                  <tr><td style="background-color: rgb(242, 242, 242)">Feature</td></tr>
                  <tr><td style="background-color: rgb(255, 255, 255)">Text</td></tr>
                  <tr><td style="background-color: rgb(0, 0, 0)"><a href="#">Button</a></td></tr>
                </table>
              </td></tr>
            </table></body></html>"##;
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Light));
        // The same with a dark override (or one that cannot be told) adapts.
        for dark in ["#1f1f1f !important", "rgb(20, 20, 20)", "black", "var(--bg)"] {
            let adaptive = html.replace("body, .email-bg { background-color: #FFFFFF !important; }", &format!("body {{ background-color: {dark}; }}"));
            assert_eq!(detect_email_theme(&adaptive), Some(EmailTheme::Adaptive), "{dark}");
        }
        // A dark block that only clears backgrounds says nothing either.
        let cleared = html.replace("#FFFFFF !important; } }", "transparent !important; } }");
        assert_eq!(detect_email_theme(&cleared), Some(EmailTheme::Light));
    }

    #[test]
    fn test_luminance_grouping_mixed_light_colors() {
        // Multiple light colors should still classify as Light
        let html = r#"<html>
            <body style="background-color: #ffffff">
                <table style="background-color: #FAF9F5">
                    <tr><td style="background-color: #F0EEE6">Content</td></tr>
                </table>
                <div style="background-color: #E4E4E4">Footer</div>
            </body>
        </html>"#;
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Light));
    }

    #[test]
    fn test_accent_td_not_treated_as_background() {
        // A single td with a dark accent color shouldn't classify the email as dark
        let html = r##"<html><body><table><tr><td bgcolor="#2672ec">Click here</td></tr></table></body></html>"##;
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Transparent));
    }

    #[test]
    fn test_deduplicate_bgcolor_and_style() {
        // Same color from both bgcolor and style on same td should be deduplicated
        let html = r##"<html><body><table><tr><td bgcolor="#2672ec" style="background-color:#2672ec">Click</td></tr></table></body></html>"##;
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Transparent));
    }

    #[test]
    fn test_lone_white_wrapper_table_is_transparent() {
        // A wrapper table with background-color:white but no body background
        // should be treated as transparent (boilerplate reset)
        let html = r#"<html><body><table style="background-color:white"><tr><td>Content</td></tr></table></body></html>"#;
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Transparent));
    }

    #[test]
    fn test_named_color_white() {
        // Body with white background is intentional
        let html = r#"<html><body style="background-color: white">Content</body></html>"#;
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Light));
    }

    #[test]
    fn test_named_color_black() {
        let html = r#"<html><body style="background-color: black">Content</body></html>"#;
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Dark));
    }

    #[test]
    fn test_rgb_color() {
        let html = r#"<html><body><table style="background-color: rgb(214, 214, 214)"><tr><td>Content</td></tr></table></body></html>"#;
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Light));
    }

    #[test]
    fn test_3_char_hex() {
        let html = r#"<html><body style="background-color: #fff">Content</body></html>"#;
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Light));
    }

    #[test]
    fn test_quoted_printable_decoding() {
        let encoded = r#"<body style=3D"background-color: #101519">"#;
        let decoded = decode_quoted_printable(encoded);
        assert!(decoded.contains("style=\"background-color:"));
    }

    #[test]
    fn test_detect_dark_with_style_tag() {
        let html = r#"<html><head><style>body { background-color: #101519; }</style></head><body>Dark</body></html>"#;
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Dark));
    }

    #[test]
    fn test_white_does_not_match_whitesmoke() {
        // "whitesmoke" is a distinct named color (very light gray, RGB 245,245,245).
        // It must NOT be misidentified as "white".
        let html = r#"<html><body style="background-color: whitesmoke">Content</body></html>"#;
        let colors = extract_background_colors(html);
        assert_eq!(colors.len(), 1);
        assert_eq!(colors[0].color, "whitesmoke");
    }

    #[test]
    fn test_white_does_not_match_ghostwhite() {
        let html = r#"<html><body style="background-color: ghostwhite">Content</body></html>"#;
        let colors = extract_background_colors(html);
        assert_eq!(colors.len(), 1);
        assert_eq!(colors[0].color, "ghostwhite");
    }

    #[test]
    fn test_white_does_not_match_floralwhite() {
        let html = r#"<html><body style="background-color: floralwhite">Content</body></html>"#;
        let colors = extract_background_colors(html);
        assert_eq!(colors.len(), 1);
        assert_eq!(colors[0].color, "floralwhite");
    }

    #[test]
    fn test_gray_does_not_match_darkgray() {
        let html = r#"<html><body style="background-color: darkgray">Content</body></html>"#;
        let colors = extract_background_colors(html);
        assert_eq!(colors.len(), 1);
        assert_eq!(colors[0].color, "darkgray");
    }

    #[test]
    fn test_gray_does_not_match_lightgray() {
        let html = r#"<html><body style="background-color: lightgray">Content</body></html>"#;
        let colors = extract_background_colors(html);
        assert_eq!(colors.len(), 1);
        assert_eq!(colors[0].color, "lightgray");
    }

    #[test]
    fn test_exact_white_still_matches() {
        let html = r#"<html><body style="background-color: white">Content</body></html>"#;
        let colors = extract_background_colors(html);
        assert_eq!(colors.len(), 1);
        assert_eq!(colors[0].color, "white");
    }

    #[test]
    fn test_named_color_in_style_tag_exact_match() {
        // Ensure style-tag extraction also uses exact matching
        let html = r#"<html><head><style>body { background-color: whitesmoke; }</style></head><body>Content</body></html>"#;
        let colors = extract_background_colors(html);
        assert!(
            colors.iter().any(|c| c.color == "whitesmoke"),
            "expected whitesmoke, got: {:?}",
            colors
        );
        assert!(
            !colors.iter().any(|c| c.color == "white"),
            "white should not match whitesmoke"
        );
    }

    #[test]
    fn test_rgba_half_alpha_reduced_weight() {
        // rgba(0,0,0,0.5) on body should have weight 1.0 * 0.5 = 0.5
        // compared to rgb(0,0,0) which would have weight 1.0
        let html_rgba =
            r#"<html><body style="background-color: rgba(0,0,0,0.5)">Content</body></html>"#;
        let html_rgb =
            r#"<html><body style="background-color: rgb(0,0,0)">Content</body></html>"#;

        let colors_rgba = extract_background_colors(html_rgba);
        let colors_rgb = extract_background_colors(html_rgb);

        assert_eq!(colors_rgba.len(), 1);
        assert_eq!(colors_rgb.len(), 1);
        assert!(
            (colors_rgba[0].element_weight - 0.5).abs() < 0.01,
            "rgba(0,0,0,0.5) on body should have weight ~0.5, got {}",
            colors_rgba[0].element_weight
        );
        assert!(
            (colors_rgb[0].element_weight - 1.0).abs() < 0.01,
            "rgb(0,0,0) on body should have weight 1.0, got {}",
            colors_rgb[0].element_weight
        );
    }

    #[test]
    fn test_rgba_fully_transparent_ignored() {
        // rgba(0,0,0,0) should be skipped entirely (alpha < 0.1)
        let html =
            r#"<html><body style="background-color: rgba(0,0,0,0)">Content</body></html>"#;
        let colors = extract_background_colors(html);
        assert!(
            colors.is_empty(),
            "Fully transparent rgba should produce no colors, got {:?}",
            colors
        );
    }

    #[test]
    fn test_rgba_full_alpha_same_as_rgb() {
        // rgba(255,255,255,1.0) should behave identically to rgb(255,255,255)
        let html_rgba =
            r#"<html><body style="background-color: rgba(255,255,255,1.0)">Content</body></html>"#;
        let html_rgb =
            r#"<html><body style="background-color: rgb(255,255,255)">Content</body></html>"#;

        assert_eq!(detect_email_theme(html_rgba), Some(EmailTheme::Light));
        assert_eq!(detect_email_theme(html_rgb), Some(EmailTheme::Light));

        let colors_rgba = extract_background_colors(html_rgba);
        let colors_rgb = extract_background_colors(html_rgb);

        assert_eq!(colors_rgba.len(), 1);
        assert_eq!(colors_rgb.len(), 1);
        assert!(
            (colors_rgba[0].element_weight - colors_rgb[0].element_weight).abs() < 0.01,
            "rgba with alpha=1.0 should have same weight as rgb"
        );
    }

    #[test]
    fn test_rgba_in_style_tag() {
        // RGBA in a <style> block should also have reduced weight
        let html = r#"<html><head><style>body { background-color: rgba(0,0,0,0.5); }</style></head><body>Content</body></html>"#;
        let colors = extract_background_colors(html);
        assert_eq!(colors.len(), 1);
        assert!(
            (colors[0].element_weight - 0.5).abs() < 0.01,
            "rgba in style tag on body should have weight ~0.5, got {}",
            colors[0].element_weight
        );
    }
    /// A newsletter laid out in many white tables, with a dark footer of a
    /// few cells and divs: light, although the dark kinds of element (td and
    /// div) outnumber the white one (table).
    fn white_newsletter_with_dark_footer(tables: usize) -> String {
        let mut html = String::from("<html><body>");
        for i in 0..tables {
            html.push_str(&format!(
                r#"<table width="600" style="background-color: #ffffff"><tr><td>Section {i}</td></tr></table>"#
            ));
        }
        html.push_str(
            r#"<table><tr><td style="background-color: #333333">Footer</td>
            <td style="background-color: #333333">Links</td>
            <td style="background-color: #333333">Unsubscribe</td></tr></table>
            <div style="background-color: #333333">Example Corp</div>
            <div style="background-color: #333333">1 Main Street</div></body></html>"#,
        );
        html
    }

    #[test]
    fn test_many_white_tables_outweigh_dark_footer() {
        let html = white_newsletter_with_dark_footer(15);
        assert_eq!(detect_email_theme(&html), Some(EmailTheme::Light));
        // Each table is one element: all fifteen are kept.
        let whites = extract_background_colors(&html).iter().filter(|c| c.color == "#ffffff").count();
        assert_eq!(whites, 15);
    }

    #[test]
    fn test_dark_mail_with_white_buttons_stays_dark() {
        let html = r##"<html><body style="background-color: #121212">
            <table style="background-color: #1a1a1a"><tr><td>Intro</td></tr></table>
            <table style="background-color: #1a1a1a"><tr><td>News</td></tr></table>
            <table style="background-color: #1a1a1a"><tr>
                <td bgcolor="#ffffff" style="background-color: #ffffff">Buy</td>
                <td bgcolor="#ffffff" style="background-color: #ffffff">Read</td>
                <td bgcolor="#ffffff" style="background-color: #ffffff">Share</td>
            </tr></table>
        </body></html>"##;
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Dark));
    }

    #[test]
    fn test_dark_body_outweighs_one_kind_of_white_element() {
        // A dark body (the canvas) with only white buttons: still dark.
        let html = r##"<html><body bgcolor="#101010"><table><tr>
            <td style="background-color: #ffffff">A</td>
            <td style="background-color: #ffffff">B</td>
            <td style="background-color: #ffffff">C</td>
            <td style="background-color: #ffffff">D</td>
        </tr></table></body></html>"##;
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Dark));
    }

    #[test]
    fn test_many_white_wrapper_tables_are_still_transparent() {
        let html = r#"<html><body>
            <table style="background-color:#ffffff"><tr><td>A</td></tr></table>
            <table style="background-color:#ffffff"><tr><td>B</td></tr></table>
            <table style="background-color:white"><tr><td>C</td></tr></table>
        </body></html>"#;
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Transparent));
    }

    #[test]
    fn test_two_dark_buttons_are_an_accent() {
        let html = r##"<html><body><table><tr>
            <td bgcolor="#2672ec">Yes</td><td bgcolor="#2672ec">No</td>
        </tr></table></body></html>"##;
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Transparent));
    }

    #[test]
    fn test_same_element_counts_once() {
        // bgcolor and style (in two spellings) on one td: one element.
        let html = r##"<html><body><table><tr><td bgcolor="white" style="background:#FFF; background-color:#ffffff">x</td></tr></table></body></html>"##;
        assert_eq!(extract_background_colors(html).len(), 1);
    }

    #[test]
    fn test_style_rules_count_per_rule() {
        // body {} is one rule (not also an element rule); tbody and .mytd are
        // not body or td rules; two td rules are two.
        let html = r#"<html><head><style>
            body { background-color: #101519; }
            tbody { background-color: #ffffff; }
            .mytd { background-color: #ffffff; }
            td { background-color: #202020; }
            table td { background-color: #202020; }
        </style></head><body>Dark</body></html>"#;
        let colors = extract_background_colors(html);
        assert_eq!(colors.iter().filter(|c| c.body).count(), 1);
        assert_eq!(colors.iter().filter(|c| c.color == "#202020").count(), 2);
        let whites: Vec<f32> = colors.iter().filter(|c| c.color == "#ffffff").map(|c| c.element_weight).collect();
        assert_eq!(whites, vec![0.3]);
        assert_eq!(detect_email_theme(html), Some(EmailTheme::Dark));
    }
}
