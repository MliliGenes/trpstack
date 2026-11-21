use super::{Panels, ScreenController};
use crate::ui::{Tone, UiTheme};
use ratatui::text::{Line, Span, Text};

pub(super) fn panels(controller: &ScreenController, theme: &UiTheme) -> Panels {
    let files = controller.preview_files();
    let mut left = Vec::new();
    let unsaved = controller
        .preview_data()
        .and_then(|preview| preview["unsaved"].as_bool())
        .unwrap_or(controller.is_dirty());
    left.push(Line::from(Span::styled(
        if unsaved {
            "Draft preview · unsaved"
        } else {
            "Saved spec preview"
        },
        theme.tone(if unsaved { Tone::Warning } else { Tone::Info }),
    )));
    left.push(Line::from(""));
    if files.is_empty() {
        left.push(Line::from(if controller.preview_data().is_some() {
            "No generated files in the plan"
        } else {
            "Press r or Enter to request a preview"
        }));
    }
    for (index, file) in files.iter().enumerate() {
        let status = file["status"].as_str().unwrap_or("unknown");
        let conflict = file["conflict"].as_str();
        let marker = if index == controller.selected() {
            "› "
        } else {
            "  "
        };
        let display_status = match conflict {
            Some("untracked") => "untracked conflict",
            Some("owned_modified") => "owned conflict",
            _ => status,
        };
        let tone = match status {
            "create" => Tone::Success,
            "update" => Tone::Info,
            "unchanged" => Tone::Normal,
            "conflict" => Tone::Error,
            _ => Tone::Warning,
        };
        left.push(Line::from(vec![
            Span::styled(
                marker,
                if index == controller.selected() {
                    theme.focused_title(true)
                } else {
                    theme.text()
                },
            ),
            Span::styled(format!("{display_status:<17}"), theme.tone(tone)),
            Span::raw(file["path"].as_str().unwrap_or("(invalid path)").to_owned()),
        ]));
    }
    left.push(Line::from(""));
    left.push(Line::from(Span::styled(
        "↑/↓ select · r refresh · preview never writes",
        theme.muted(),
    )));

    let mut right = Vec::new();
    if let Some(file) = controller.selected_preview_file() {
        let path = file["path"].as_str().unwrap_or("(invalid path)");
        let status = file["status"].as_str().unwrap_or("unknown");
        let conflict = file["conflict"].as_str();
        right.push(Line::from(Span::styled(path.to_owned(), theme.title())));
        right.push(Line::from(format!(
            "Status: {}{}",
            status,
            conflict
                .map(|kind| format!(" · {kind}"))
                .unwrap_or_default()
        )));
        right.push(Line::from(""));
        let diff = file["diff"].as_str().unwrap_or_default();
        if diff.is_empty() {
            right.push(Line::from("No content changes"));
        } else {
            let lines = diff.lines().collect::<Vec<_>>();
            for line in lines.iter().take(18) {
                let tone = if line.starts_with('+') {
                    Tone::Success
                } else if line.starts_with('-') {
                    Tone::Error
                } else {
                    Tone::Normal
                };
                right.push(Line::from(Span::styled(
                    (*line).to_owned(),
                    theme.tone(tone),
                )));
            }
            if lines.len() > 18 {
                right.push(Line::from(Span::styled(
                    format!("… {} more diff lines", lines.len() - 18),
                    theme.muted(),
                )));
            }
        }
    } else if let Some(preview) = controller.preview_data() {
        right.push(Line::from("Preview plan"));
        right.push(Line::from(format!(
            "Revision: {}",
            preview["revision"].as_u64().unwrap_or(0)
        )));
        right.push(Line::from("No file selected"));
    } else {
        right.push(Line::from("Preview is not available yet."));
    }

    Panels {
        left_title: "Planned files".to_owned(),
        left: Text::from(left),
        right_title: "Diff detail".to_owned(),
        right: Text::from(right),
    }
}
