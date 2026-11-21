use super::{diagnostics_lines, Panels, ScreenController};
use crate::ui::{Tone, UiTheme};
use ratatui::text::{Line, Span, Text};
use serde_json::Value;

pub(super) fn panels(controller: &ScreenController, theme: &UiTheme) -> Panels {
    let mut left = Vec::new();
    let mut right = Vec::new();
    let report = controller.doctor_report();
    if let Some(report) = report {
        left.push(Line::from(Span::styled("Host tools", theme.title())));
        if let Some(tools) = report.get("tools").and_then(Value::as_object) {
            for (name, status) in tools {
                let available = status["available"].as_bool().unwrap_or(false);
                let version = status["version"].as_str();
                left.push(Line::from(vec![
                    Span::styled(
                        if available { "✓ " } else { "× " },
                        theme.tone(if available {
                            Tone::Success
                        } else {
                            Tone::Error
                        }),
                    ),
                    Span::styled(name.clone(), theme.title()),
                    Span::raw(
                        version
                            .map(|value| format!(" · {value}"))
                            .unwrap_or_else(|| {
                                if available {
                                    " · available".to_owned()
                                } else {
                                    " · unavailable".to_owned()
                                }
                            }),
                    ),
                ]));
            }
        } else {
            left.push(Line::from("No tool data returned by the bridge."));
        }
        left.push(Line::from(""));
        left.push(Line::from(Span::styled("App ports", theme.title())));
        match report.get("ports").and_then(Value::as_array) {
            Some(ports) if !ports.is_empty() => {
                for port in ports {
                    let available = port["available"].as_bool().unwrap_or(false);
                    left.push(Line::from(vec![
                        Span::styled(
                            if available { "✓ " } else { "! " },
                            theme.tone(if available {
                                Tone::Success
                            } else {
                                Tone::Warning
                            }),
                        ),
                        Span::raw(format!(
                            "{} · {}",
                            port["port"].as_u64().unwrap_or_default(),
                            if available { "available" } else { "in use" }
                        )),
                    ]));
                }
            }
            _ => left.push(Line::from("No app ports configured.")),
        }
        right.push(Line::from(Span::styled("Spec diagnostics", theme.title())));
        right.push(Line::from(""));
        let diagnostics = diagnostics_lines(controller, None, theme);
        if diagnostics.is_empty() {
            right.push(Line::from("No spec validation issues."));
        } else {
            right.extend(diagnostics);
        }
        right.push(Line::from(""));
        right.push(Line::from(Span::styled(
            "Read-only checks · r/Enter refresh",
            theme.muted(),
        )));
    } else {
        left.push(Line::from("Press r or Enter to run doctor checks."));
        right.push(Line::from("The bridge checks tools and configured ports."));
    }
    Panels {
        left_title: "Environment".to_owned(),
        left: Text::from(left),
        right_title: "Validation".to_owned(),
        right: Text::from(right),
    }
}
