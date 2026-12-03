// Desktop shell for ShibaMark; everything lives in lib.rs.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    shibamark_desktop::run();
}
