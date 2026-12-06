use std::fs;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::process::ExitCode;

use clap::{Args, Parser, Subcommand};
use rib_web::{Project, dev, serve};

#[derive(Parser)]
#[command(version, about = "Ribbath native web framework")]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Args)]
struct Location {
    #[arg(default_value = ".")]
    project: PathBuf,
    #[arg(long, visible_alias = "taban", default_value = "")]
    base: String,
}

#[derive(Subcommand)]
enum Command {
    /// Validate routes, templates and component references.
    Check(Location),
    /// Render static routes and copy assets into a deployment directory.
    #[command(visible_alias = "derle")]
    Build {
        #[command(flatten)]
        location: Location,
        #[arg(long)]
        out: Option<PathBuf>,
    },
    /// Compile `.rib` pages and components AOT into zero-JSON native Rust source code.
    Codegen {
        #[arg(default_value = ".")]
        project: PathBuf,
        #[arg(long)]
        out: Option<PathBuf>,
    },
    /// Serve the compiled route table directly on Hyper 1.x and render pages on demand.
    #[command(visible_alias = "baslat")]
    Start {
        #[command(flatten)]
        location: Location,
        #[arg(long, default_value = "127.0.0.1:3100")]
        listen: SocketAddr,
    },
    /// Recompile in the background when native project files change.
    #[command(visible_alias = "gelistir")]
    Dev {
        #[command(flatten)]
        location: Location,
        #[arg(long, default_value = "127.0.0.1:3100")]
        listen: SocketAddr,
    },
}

fn main() -> ExitCode {
    if let Err(error) = run(Cli::parse().command) {
        eprintln!("rib: {error}");
        return ExitCode::FAILURE;
    }
    ExitCode::SUCCESS
}

fn run(command: Command) -> Result<(), String> {
    match command {
        Command::Check(location) => {
            let project = Project::open(location.project, &location.base)?;
            println!("{} routes checked", project.route_count());
        }
        Command::Build { location, out } => {
            let project = Project::open(&location.project, &location.base)?;
            let output = out.unwrap_or_else(|| location.project.join("dist"));
            println!(
                "{} static routes → {}",
                project.build(&output)?,
                output.display()
            );
        }
        Command::Codegen { project, out } => {
            let generated = rib_core::codegen::compile_project_to_rust(&project)?;
            if let Some(target) = out {
                if let Some(parent) = target.parent() {
                    if !parent.as_os_str().is_empty() {
                        fs::create_dir_all(parent)
                            .map_err(|e| format!("{}: {e}", parent.display()))?;
                    }
                }
                fs::write(&target, &generated)
                    .map_err(|e| format!("{}: {e}", target.display()))?;
                println!("AOT Rust module written → {}", target.display());
            } else {
                print!("{generated}");
            }
        }
        Command::Start { location, listen } => {
            let project = Project::open(location.project, &location.base)?;
            runtime()?
                .block_on(serve(project, listen))
                .map_err(|e| e.to_string())?;
        }
        Command::Dev { location, listen } => {
            runtime()?.block_on(dev(location.project, location.base, listen))?
        }
    }
    Ok(())
}

fn runtime() -> Result<tokio::runtime::Runtime, String> {
    tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .map_err(|e| e.to_string())
}
