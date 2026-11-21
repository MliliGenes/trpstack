fn main() {
    if let Err(error) = ui::run() {
        eprintln!("trpstack-tui: {error}");
        std::process::exit(1);
    }
}

pub mod screens;
pub mod state;
pub mod transport;
pub mod ui;
