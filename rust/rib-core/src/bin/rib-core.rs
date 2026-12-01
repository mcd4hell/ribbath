//! `rib-core` — Rust altyapısı CLI.
//!
//!   rib-core parse-template <dosya>      şablon AST'ını JSON olarak yaz
//!   rib-core parse-template -            stdin'den oku
//!   rib-core split-source <dosya>        <script>/<style> ayrımını JSON yaz
//!   rib-core scope-css <dosya> <sınıf>   bileşen CSS'ini kapsamla
//!   rib-core scope-css - <sınıf>         stdin'den oku
//!   rib-core bench <dosya> [n]           n kez ayrıştırıp süreyi raporla

use std::io::Read;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let cmd = args.get(1).map(|s| s.as_str()).unwrap_or("yardim");
    let code = match cmd {
        "parse-template" => {
            let src = read_input(args.get(2));
            match rib_core::parse::parse_template_json(&src, None) {
                Ok(v) => {
                    println!("{}", serde_json::to_string(&v).unwrap());
                    0
                }
                Err(e) => {
                    eprintln!("{}", e.message());
                    1
                }
            }
        }
        "split-source" => {
            let src = read_input(args.get(2));
            let s = rib_core::parse::split_source(&src);
            let out = serde_json::json!({
                "script": s.script,
                "scriptOffset": s.script_offset,
                "style": s.style,
                "serverScript": s.server_script,
                "serverOffset": s.server_offset,
                "template": s.template,
            });
            println!("{}", serde_json::to_string(&out).unwrap());
            0
        }
        "scope-css" => {
            let src = read_input(args.get(2));
            let cls = args.get(3).cloned().unwrap_or_default();
            println!("{}", rib_core::css::scope_css(&src, &cls));
            0
        }
        "bench" => {
            let src = read_input(args.get(2));
            let n: usize = args.get(3).and_then(|s| s.parse().ok()).unwrap_or(1000);
            // warmup
            let _ = rib_core::parse::parse_template_arena(&src, None);
            let t0 = std::time::Instant::now();
            let mut count = 0usize;
            for _ in 0..n {
                if rib_core::parse::parse_template_arena(&src, None).is_ok() {
                    count += 1;
                }
            }
            let el = t0.elapsed();
            eprintln!("{} ayrıştırma, {:?} toplam, {:.1} µs/çağrı, {} kaynak-birimi", count, el, el.as_micros() as f64 / n as f64, src.len());
            0
        }
        _ => {
            eprintln!("Kullanım: rib-core parse-template|split-source|scope-css|bench ...");
            2
        }
    };
    std::process::exit(code);
}

fn read_input(arg: Option<&String>) -> String {
    match arg {
        Some(p) if p != "-" => std::fs::read_to_string(p).expect("dosya okunamadı"),
        _ => {
            let mut buf = String::new();
            std::io::stdin().read_to_string(&mut buf).expect("stdin okunamadı");
            buf
        }
    }
}

