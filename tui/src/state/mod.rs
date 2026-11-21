#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Focus {
    List,
    Details,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum QuitState {
    Running,
    ConfirmDiscard,
    QuitRequested,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum QuitChoice {
    Discard,
    Cancel,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Transition {
    Unchanged,
    Changed,
    ConfirmDiscard,
    Quit,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Action<Draft> {
    FocusNext,
    FocusPrevious,
    SetFocus(Focus),
    EditDraft(Draft),
    Undo,
    Redo,
    SaveSucceeded,
    RequestQuit,
    ResolveQuit(QuitChoice),
}

/// UI-only draft/history state. The draft remains an opaque value: validation,
/// spec interpretation, and persistence stay with the TypeScript bridge.
#[derive(Clone, Debug)]
pub struct EditorState<Draft> {
    focus: Focus,
    quit: QuitState,
    saved: Draft,
    history: Vec<Draft>,
    cursor: usize,
}

impl<Draft: Clone + PartialEq> EditorState<Draft> {
    pub fn new(initial_draft: Draft) -> Self {
        Self {
            focus: Focus::List,
            quit: QuitState::Running,
            saved: initial_draft.clone(),
            history: vec![initial_draft],
            cursor: 0,
        }
    }

    pub fn focus(&self) -> Focus {
        self.focus
    }

    pub fn quit_state(&self) -> QuitState {
        self.quit
    }

    pub fn draft(&self) -> &Draft {
        &self.history[self.cursor]
    }

    pub fn saved_draft(&self) -> &Draft {
        &self.saved
    }

    pub fn is_dirty(&self) -> bool {
        self.draft() != &self.saved
    }

    pub fn can_generate(&self) -> bool {
        !self.is_dirty()
    }

    pub fn can_undo(&self) -> bool {
        self.cursor > 0
    }

    pub fn can_redo(&self) -> bool {
        self.cursor + 1 < self.history.len()
    }

    /// Apply one typed UI action and return any effect the shell should handle.
    pub fn reduce(&mut self, action: Action<Draft>) -> Transition {
        match self.quit {
            QuitState::QuitRequested => Transition::Unchanged,
            QuitState::ConfirmDiscard => match action {
                Action::ResolveQuit(QuitChoice::Discard) => {
                    self.quit = QuitState::QuitRequested;
                    Transition::Quit
                }
                Action::ResolveQuit(QuitChoice::Cancel) => {
                    self.quit = QuitState::Running;
                    Transition::Changed
                }
                _ => Transition::Unchanged,
            },
            QuitState::Running => self.reduce_running(action),
        }
    }

    fn reduce_running(&mut self, action: Action<Draft>) -> Transition {
        match action {
            Action::FocusNext | Action::FocusPrevious => {
                self.focus = match self.focus {
                    Focus::List => Focus::Details,
                    Focus::Details => Focus::List,
                };
                Transition::Changed
            }
            Action::SetFocus(focus) => {
                if self.focus == focus {
                    Transition::Unchanged
                } else {
                    self.focus = focus;
                    Transition::Changed
                }
            }
            Action::EditDraft(draft) => self.record_draft(draft),
            Action::Undo => {
                if !self.can_undo() {
                    return Transition::Unchanged;
                }
                self.cursor -= 1;
                Transition::Changed
            }
            Action::Redo => {
                if !self.can_redo() {
                    return Transition::Unchanged;
                }
                self.cursor += 1;
                Transition::Changed
            }
            Action::SaveSucceeded => {
                if !self.is_dirty() {
                    return Transition::Unchanged;
                }
                self.saved = self.draft().clone();
                self.history = vec![self.saved.clone()];
                self.cursor = 0;
                Transition::Changed
            }
            Action::RequestQuit => {
                if self.is_dirty() {
                    self.quit = QuitState::ConfirmDiscard;
                    Transition::ConfirmDiscard
                } else {
                    self.quit = QuitState::QuitRequested;
                    Transition::Quit
                }
            }
            Action::ResolveQuit(_) => Transition::Unchanged,
        }
    }

    fn record_draft(&mut self, draft: Draft) -> Transition {
        if self.draft() == &draft {
            return Transition::Unchanged;
        }
        self.history.truncate(self.cursor + 1);
        self.history.push(draft);
        self.cursor += 1;
        Transition::Changed
    }
}

#[cfg(test)]
mod tests;
