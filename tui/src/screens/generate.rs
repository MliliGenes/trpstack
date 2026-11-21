use super::{Panels, ScreenController};
use crate::ui::{Tone, UiTheme};
use ratatui::text::{Line, Span, Text};
use serde_json::Value;

pub(super) fn panels(controller: &ScreenController, theme: &UiTheme) -> Panels {
    let files = controller.preview_files();
    let mut left = vec![Line::from(Span::styled(
        "Apply generated files",
        theme.title(),
    ))];
    left.push(Line::from(""));
    if files.is_empty() {
        left.push(Line::from(if controller.preview_data().is_some() {
            "The plan contains no generated files."
        } else {
            "Press r to build an apply plan."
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
        let display = match conflict {
            Some("untracked") => "untracked · protected",
            Some("owned_modified") => "owned · force required",
            _ => status,
        };
        let tone = if status == "conflict" {
            Tone::Error
        } else if status == "create" {
            Tone::Success
        } else if status == "update" {
            Tone::Info
        } else {
            Tone::Normal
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
            Span::styled(format!("{display:<24}"), theme.tone(tone)),
            Span::raw(file["path"].as_str().unwrap_or("(invalid path)").to_owned()),
        ]));
    }
    left.push(Line::from(""));
    left.push(Line::from(Span::styled(
        "Enter plans/asks · y confirms · r refreshes",
        theme.muted(),
    )));

    let mut right = vec![Line::from(Span::styled("Apply summary", theme.title()))];
    if let Some(result) = controller.apply_result() {
        right.push(Line::from(Span::styled(
            "Last apply succeeded",
            theme.tone(Tone::Success),
        )));
        right.push(Line::from(format!("Created: {}", count(result, "created"))));
        right.push(Line::from(format!("Updated: {}", count(result, "updated"))));
        right.push(Line::from(format!(
            "Unchanged: {}",
            count(result, "unchanged")
        )));
    } else {
        let (creates, updates, unchanged, conflicts) = count_statuses(files);
        right.push(Line::from(format!("Create: {creates} · update: {updates}")));
        right.push(Line::from(format!(
            "Unchanged: {unchanged} · conflicts: {conflicts}"
        )));
        right.push(Line::from(""));
        let unsaved = controller
            .preview_data()
            .and_then(|preview| preview["unsaved"].as_bool())
            .unwrap_or(controller.is_dirty());
        if unsaved {
            right.push(Line::from(Span::styled(
                "Blocked: save the unsaved spec draft first.",
                theme.tone(Tone::Warning),
            )));
        } else if has_untracked(files) {
            right.push(Line::from(Span::styled(
                "Blocked: untracked conflicts are never overwritten.",
                theme.tone(Tone::Error),
            )));
        } else if has_owned_modified(files) {
            right.push(Line::from(Span::styled(
                "Owned modified files require explicit force confirmation.",
                theme.tone(Tone::Warning),
            )));
        } else if controller.preview_data().is_some() {
            right.push(Line::from("Safe to apply after explicit confirmation."));
        }
    }
    right.push(Line::from(""));
    right.push(Line::from(Span::styled(
        "Containers are not started by TrpStack.",
        theme.muted(),
    )));

    Panels {
        left_title: "Apply plan".to_owned(),
        left: Text::from(left),
        right_title: "Result and safeguards".to_owned(),
        right: Text::from(right),
    }
}

fn count(result: &Value, key: &str) -> u64 {
    result[key].as_u64().unwrap_or(0)
}

fn count_statuses(files: &[Value]) -> (usize, usize, usize, usize) {
    files.iter().fold((0, 0, 0, 0), |mut counts, file| {
        match file["status"].as_str().unwrap_or_default() {
            "create" => counts.0 += 1,
            "update" => counts.1 += 1,
            "unchanged" => counts.2 += 1,
            "conflict" => counts.3 += 1,
            _ => {}
        }
        counts
    })
}

fn has_untracked(files: &[Value]) -> bool {
    files.iter().any(|file| file["conflict"] == "untracked")
}

fn has_owned_modified(files: &[Value]) -> bool {
    files
        .iter()
        .any(|file| file["conflict"] == "owned_modified")
}
