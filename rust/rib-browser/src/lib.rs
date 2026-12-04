#[cfg(target_arch = "wasm32")]
mod browser;
#[cfg(all(target_arch = "wasm32", feature = "motion"))]
mod motion;
#[cfg(all(target_arch = "wasm32", feature = "navigation"))]
mod navigation;
