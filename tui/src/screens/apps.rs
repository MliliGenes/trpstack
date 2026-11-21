use super::{diagnostics_lines, Panels, ScreenController};
use crate::ui::UiTheme;
use ratatui::text::{Line, Span, Text};
use serde_json::Value;

pub(super) fn panels(controller: &ScreenController, theme: &UiTheme) -> Panels {
    let names = controller.app_names();
    let selected = controller.selected();
    let mut left = names
        .iter()
        .enumerate()
        .map(|(index, name)| {
            let kind = controller
                .spec()
                .and_then(|spec| spec.get("apps"))
                .and_then(|apps| apps.get(name))
                .and_then(|app| app.get("kind"))
                .and_then(Value::as_str)
                .unwrap_or("invalid");
            let marker = if index == selected { "› " } else { "  " };
            Line::from(vec![
                Span::styled(
                    marker,
                    if index == selected {
                        theme.focused_title(true)
                    } else {
                        theme.text()
                    },
                ),
                Span::styled(name.clone(), theme.title()),
                Span::raw(format!("  ·  {kind}")),
            ])
        })
        .collect::<Vec<_>>();
    if names.is_empty() {
        left.push(Line::from("No apps yet"));
    }
    left.push(Line::from(""));
    left.push(Line::from(Span::styled(
        "a add · e edit · d delete",
        theme.muted(),
    )));

    let Some(name) = names.get(selected) else {
        return Panels {
            left_title: "Apps".to_owned(),
            left: Text::from(left),
            right_title: "App details".to_owned(),
            right: Text::from(vec![Line::from("Select an app or press a to add one.")]),
        };
    };
    let app = controller
        .spec()
        .and_then(|spec| spec.get("apps"))
        .and_then(|apps| apps.get(name));
    let kind = string_at(app, "kind", "(missing)");
    let runtime = string_at(app, "runtime", "inherited");
    let port = app
        .and_then(|app| app.get("port"))
        .and_then(Value::as_u64)
        .map(|value| value.to_string())
        .unwrap_or_else(|| "none".to_owned());
    let dependencies = app
        .and_then(|app| app.get("depends_on"))
        .and_then(Value::as_array)
        .map(|values| {
            values
                .iter()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join(", ")
        })
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "none".to_owned());
    let packages = app
        .and_then(|app| app.get("packages"))
        .and_then(Value::as_object)
        .map(|values| {
            values
                .iter()
                .map(|(name, version)| format!("{name}@{}", version.as_str().unwrap_or("?")))
                .collect::<Vec<_>>()
                .join(", ")
        })
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "none".to_owned());
    let mut right = vec![
        Line::from(Span::styled(name.clone(), theme.title())),
        field_line(0, controller.field_selected(), "Kind", &kind, theme),
        field_line(
            1,
            controller.field_selected(),
            "Runtime override",
            &runtime,
            theme,
        ),
        field_line(2, controller.field_selected(), "Port", &port, theme),
        field_line(
            3,
            controller.field_selected(),
            "Dependencies",
            &dependencies,
            theme,
        ),
        field_line(4, controller.field_selected(), "Packages", &packages, theme),
        Line::from(""),
        Line::from(Span::styled(
            "Enter/e edits · Tab focuses details",
            theme.muted(),
        )),
    ];
    right.extend(diagnostics_lines(
        controller,
        Some(&format!("apps.{name}")),
        theme,
    ));
    Panels {
        left_title: "Apps".to_owned(),
        left: Text::from(left),
        right_title: format!("App: {name}"),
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
