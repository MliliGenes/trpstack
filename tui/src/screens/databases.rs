use super::{diagnostics_lines, Panels, ScreenController};
use crate::ui::UiTheme;
use ratatui::text::{Line, Span, Text};
use serde_json::Value;

pub(super) fn panels(controller: &ScreenController, theme: &UiTheme) -> Panels {
    let names = controller.database_names();
    let selected = controller.selected();
    let mut left = names
        .iter()
        .enumerate()
        .map(|(index, name)| {
            let engine = controller
                .spec()
                .and_then(|spec| spec.get("databases"))
                .and_then(|entries| entries.get(name))
                .and_then(|database| database.get("engine"))
                .and_then(Value::as_str)
                .unwrap_or("invalid");
            Line::from(vec![
                Span::styled(
                    if index == selected { "› " } else { "  " },
                    if index == selected {
                        theme.focused_title(true)
                    } else {
                        theme.text()
                    },
                ),
                Span::styled(name.clone(), theme.title()),
                Span::raw(format!("  ·  {engine}")),
            ])
        })
        .collect::<Vec<_>>();
    if names.is_empty() {
        left.push(Line::from("No databases yet"));
    }
    left.push(Line::from(""));
    left.push(Line::from(Span::styled(
        "a add · e edit · d delete",
        theme.muted(),
    )));

    let Some(name) = names.get(selected) else {
        return Panels {
            left_title: "Databases".to_owned(),
            left: Text::from(left),
            right_title: "Database details".to_owned(),
            right: Text::from(vec![Line::from("Select a database or press a to add one.")]),
        };
    };
    let database = controller
        .spec()
        .and_then(|spec| spec.get("databases"))
        .and_then(|entries| entries.get(name));
    let engine = string_at(database, "engine", "(missing)");
    let version = string_at(database, "version", "default");
    let volume = database
        .and_then(|value| value.get("volume"))
        .and_then(Value::as_bool)
        .map(|value| value.to_string())
        .unwrap_or_else(|| "default".to_owned());
    let mut right = vec![
        Line::from(Span::styled(name.clone(), theme.title())),
        field_line(0, controller.field_selected(), "Engine", &engine, theme),
        field_line(1, controller.field_selected(), "Version", &version, theme),
        field_line(
            2,
            controller.field_selected(),
            "Persistent volume",
            &volume,
            theme,
        ),
        Line::from(""),
        Line::from(Span::styled(
            "Enter/e edits · Tab focuses details",
            theme.muted(),
        )),
    ];
    right.extend(diagnostics_lines(
        controller,
        Some(&format!("databases.{name}")),
        theme,
    ));
    Panels {
        left_title: "Databases".to_owned(),
        left: Text::from(left),
        right_title: format!("Database: {name}"),
        right: Text::from(right),
    }
}

fn field_line(
    index: usize,
    selected: usize,
    label: &str,
    value: &str,
    theme: &UiTheme,
) -> Line<'static> {
    Line::from(vec![
        Span::styled(
            if index == selected { "› " } else { "  " },
            if index == selected {
                theme.focused_title(true)
            } else {
                theme.text()
            },
        ),
        Span::styled(format!("{label}: "), theme.title()),
        Span::raw(value.to_owned()),
    ])
}

fn string_at(value: Option<&Value>, key: &str, default: &str) -> String {
    value
        .and_then(|value| value.get(key))
        .and_then(Value::as_str)
        .unwrap_or(default)
        .to_owned()
}
