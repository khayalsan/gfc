// Small native CLI for the installed-app smoke test. No shell or runtime dependencies.
use std::{env, ffi::OsString, fs, path::PathBuf, process::ExitCode};

fn run(args: &[OsString]) -> Result<(), String> {
    match args {
        [arg] if arg == "--help" => {
            println!(
                "Usage: gfc-fixture [OPTIONS]\n\nOptions:\n  --config FILE  Read the text configuration file"
            );
        }
        [option, path] if option == "--config" => {
            let content = fs::read_to_string(PathBuf::from(path)).map_err(|e| e.to_string())?;
            println!("GFC_SMOKE_OK {}", content.trim());
        }
        _ => return Err("expected --config FILE or --help".into()),
    }
    Ok(())
}
fn main() -> ExitCode {
    match run(&env::args_os().skip(1).collect::<Vec<_>>()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}
