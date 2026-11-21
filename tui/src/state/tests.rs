use super::{Action, EditorState, Focus, QuitChoice, QuitState, Transition};

#[test]
fn focus_actions_cycle_between_list_and_details() {
    let mut state = EditorState::new("saved".to_owned());
    assert_eq!(state.focus(), Focus::List);

    assert_eq!(state.reduce(Action::FocusNext), Transition::Changed);
    assert_eq!(state.focus(), Focus::Details);
    assert_eq!(state.reduce(Action::FocusPrevious), Transition::Changed);
    assert_eq!(state.focus(), Focus::List);
    assert_eq!(
        state.reduce(Action::SetFocus(Focus::List)),
        Transition::Unchanged
    );
    assert_eq!(
        state.reduce(Action::SetFocus(Focus::Details)),
        Transition::Changed
    );
    assert_eq!(state.focus(), Focus::Details);
}

#[test]
fn edits_update_dirty_state_and_support_undo_redo_and_branching() {
    let mut state = EditorState::new("saved".to_owned());
    assert!(!state.is_dirty());
    assert!(state.can_generate());
    assert!(!state.can_undo());
    assert!(!state.can_redo());
    assert_eq!(
        state.reduce(Action::EditDraft("first".to_owned())),
        Transition::Changed
    );
    assert!(state.is_dirty());
    assert!(!state.can_generate());
    assert_eq!(state.draft(), "first");
    assert_eq!(
        state.reduce(Action::EditDraft("first".to_owned())),
        Transition::Unchanged
    );
    assert_eq!(
        state.reduce(Action::EditDraft("second".to_owned())),
        Transition::Changed
    );
    assert_eq!(state.draft(), "second");

    assert_eq!(state.reduce(Action::Undo), Transition::Changed);
    assert_eq!(state.draft(), "first");
    assert!(state.can_redo());
    assert_eq!(state.reduce(Action::Undo), Transition::Changed);
    assert_eq!(state.draft(), "saved");
    assert!(!state.is_dirty());
    assert!(state.can_generate());
    assert_eq!(state.reduce(Action::Undo), Transition::Unchanged);

    assert_eq!(state.reduce(Action::Redo), Transition::Changed);
    assert_eq!(state.draft(), "first");
    assert!(state.is_dirty());
    assert_eq!(
        state.reduce(Action::EditDraft("branch".to_owned())),
        Transition::Changed
    );
    assert_eq!(state.draft(), "branch");
    assert!(!state.can_redo(), "a new edit discards the old redo branch");
    assert_eq!(state.reduce(Action::Redo), Transition::Unchanged);
}

#[test]
fn successful_save_sets_a_new_baseline_and_clears_old_history() {
    let mut state = EditorState::new(0_u32);
    state.reduce(Action::EditDraft(1));
    state.reduce(Action::EditDraft(2));
    assert!(state.is_dirty());

    assert_eq!(state.reduce(Action::SaveSucceeded), Transition::Changed);
    assert_eq!(state.saved_draft(), &2);
    assert_eq!(state.draft(), &2);
    assert!(!state.is_dirty());
    assert!(state.can_generate());
    assert!(!state.can_undo());
    assert!(!state.can_redo());
    assert_eq!(state.reduce(Action::SaveSucceeded), Transition::Unchanged);
}

#[test]
fn clean_quit_is_immediate_and_accepted_quit_ignores_later_actions() {
    let mut state = EditorState::new("saved".to_owned());
    assert_eq!(state.reduce(Action::RequestQuit), Transition::Quit);
    assert_eq!(state.quit_state(), QuitState::QuitRequested);
    assert_eq!(
        state.reduce(Action::EditDraft("late edit".to_owned())),
        Transition::Unchanged
    );
    assert_eq!(state.draft(), "saved");
}

#[test]
fn dirty_quit_requires_confirmation_and_cancel_preserves_the_draft() {
    let mut state = EditorState::new("saved".to_owned());
    state.reduce(Action::EditDraft("draft".to_owned()));
    assert_eq!(
        state.reduce(Action::RequestQuit),
        Transition::ConfirmDiscard
    );
    assert_eq!(state.quit_state(), QuitState::ConfirmDiscard);
    assert!(state.is_dirty());
    assert_eq!(
        state.reduce(Action::EditDraft("ignored while confirming".to_owned())),
        Transition::Unchanged
    );
    assert_eq!(
        state.reduce(Action::ResolveQuit(QuitChoice::Cancel)),
        Transition::Changed
    );
    assert_eq!(state.quit_state(), QuitState::Running);
    assert_eq!(state.draft(), "draft");
    assert!(state.is_dirty());

    assert_eq!(
        state.reduce(Action::RequestQuit),
        Transition::ConfirmDiscard
    );
    assert_eq!(
        state.reduce(Action::ResolveQuit(QuitChoice::Discard)),
        Transition::Quit
    );
    assert_eq!(state.quit_state(), QuitState::QuitRequested);
}

#[test]
fn quit_resolution_outside_the_confirmation_dialog_is_ignored() {
    let mut state = EditorState::new("saved".to_owned());
    assert_eq!(
        state.reduce(Action::ResolveQuit(QuitChoice::Discard)),
        Transition::Unchanged
    );
    assert_eq!(state.quit_state(), QuitState::Running);
}
