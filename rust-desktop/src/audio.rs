use std::fs::File;
use std::io::BufReader;
use std::path::PathBuf;
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use rodio::{Decoder, OutputStream, Sink, Source};

#[derive(Debug, Clone, Default)]
pub struct AudioStateSnapshot {
    pub is_playing: bool,
    pub has_track: bool,
    pub position_secs: f32,
    pub duration_secs: f32,
    pub volume: f32,
    pub finished_counter: u64,
    pub last_error: Option<String>,
}

enum AudioCmd {
    PlayFile {
        path: PathBuf,
        fallback_duration_secs: f32,
    },
    TogglePause,
    SetPaused(bool),
    Seek(f32),
    SetVolume(f32),
    Stop,
}

pub struct AudioEngine {
    tx: Sender<AudioCmd>,
    state: Arc<Mutex<AudioStateSnapshot>>,
}

impl AudioEngine {
    pub fn spawn() -> Self {
        let (tx, rx): (Sender<AudioCmd>, Receiver<AudioCmd>) = mpsc::channel();
        let state = Arc::new(Mutex::new(AudioStateSnapshot {
            volume: 0.85,
            ..Default::default()
        }));
        let state_thread = Arc::clone(&state);

        thread::Builder::new()
            .name("bm-audio-engine".to_string())
            .spawn(move || {
                run_audio_loop(rx, state_thread);
            })
            .expect("Failed to spawn native audio thread");

        Self { tx, state }
    }

    pub fn play_file(&self, path: PathBuf, fallback_duration_secs: f32) {
        let _ = self.tx.send(AudioCmd::PlayFile {
            path,
            fallback_duration_secs,
        });
    }

    pub fn toggle_pause(&self) {
        let _ = self.tx.send(AudioCmd::TogglePause);
    }

    #[allow(dead_code)]
    pub fn set_paused(&self, paused: bool) {
        let _ = self.tx.send(AudioCmd::SetPaused(paused));
    }

    pub fn seek(&self, secs: f32) {
        let _ = self.tx.send(AudioCmd::Seek(secs.max(0.0)));
    }

    pub fn set_volume(&self, volume: f32) {
        let _ = self.tx.send(AudioCmd::SetVolume(volume.clamp(0.0, 1.0)));
    }

    pub fn stop(&self) {
        let _ = self.tx.send(AudioCmd::Stop);
    }

    pub fn snapshot(&self) -> AudioStateSnapshot {
        self.state
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default()
    }
}

fn run_audio_loop(rx: Receiver<AudioCmd>, state: Arc<Mutex<AudioStateSnapshot>>) {
    let output = OutputStream::try_default();
    let (_stream, stream_handle) = match output {
        Ok(pair) => pair,
        Err(e) => {
            if let Ok(mut g) = state.lock() {
                g.last_error = Some(format!("Error abriendo salida de audio CoreAudio: {e}"));
            }
            return;
        }
    };

    let mut sink: Option<Sink> = None;
    let mut volume = 0.85f32;
    let mut duration_secs = 0.0f32;
    let mut active_track = false;

    loop {
        match rx.recv_timeout(Duration::from_millis(80)) {
            Ok(cmd) => match cmd {
                AudioCmd::PlayFile {
                    path,
                    fallback_duration_secs,
                } => {
                    if let Some(old) = sink.take() {
                        old.stop();
                    }
                    active_track = false;

                    match File::open(&path) {
                        Ok(file) => match Decoder::new(BufReader::new(file)) {
                            Ok(source) => {
                                duration_secs = source
                                    .total_duration()
                                    .map(|d| d.as_secs_f32())
                                    .filter(|d| *d > 0.0)
                                    .unwrap_or(fallback_duration_secs);

                                match Sink::try_new(&stream_handle) {
                                    Ok(new_sink) => {
                                        new_sink.set_volume(volume);
                                        new_sink.append(source);
                                        new_sink.play();
                                        sink = Some(new_sink);
                                        active_track = true;
                                        if let Ok(mut g) = state.lock() {
                                            g.has_track = true;
                                            g.is_playing = true;
                                            g.position_secs = 0.0;
                                            g.duration_secs = duration_secs;
                                            g.last_error = None;
                                        }
                                    }
                                    Err(e) => {
                                        if let Ok(mut g) = state.lock() {
                                            g.last_error = Some(format!("Error de dispositivo de audio: {e}"));
                                        }
                                    }
                                }
                            }
                            Err(e) => {
                                if let Ok(mut g) = state.lock() {
                                    g.last_error = Some(format!("Formato de audio no soportado: {e}"));
                                }
                            }
                        },
                        Err(e) => {
                            if let Ok(mut g) = state.lock() {
                                g.last_error = Some(format!("No se pudo leer archivo local: {e}"));
                            }
                        }
                    }
                }
                AudioCmd::TogglePause => {
                    if let Some(ref s) = sink {
                        if s.is_paused() {
                            s.play();
                        } else {
                            s.pause();
                        }
                    }
                }
                AudioCmd::SetPaused(paused) => {
                    if let Some(ref s) = sink {
                        if paused {
                            s.pause();
                        } else {
                            s.play();
                        }
                    }
                }
                AudioCmd::Seek(secs) => {
                    if let Some(ref s) = sink {
                        let clamped = if duration_secs > 0.0 {
                            secs.min((duration_secs - 0.5).max(0.0))
                        } else {
                            secs
                        };
                        if let Err(e) = s.try_seek(Duration::from_secs_f32(clamped)) {
                            if let Ok(mut g) = state.lock() {
                                g.last_error = Some(format!("No se pudo adelantar esta pista: {e}"));
                            }
                        }
                    }
                }
                AudioCmd::SetVolume(v) => {
                    volume = v;
                    if let Some(ref s) = sink {
                        s.set_volume(volume);
                    }
                    if let Ok(mut g) = state.lock() {
                        g.volume = volume;
                    }
                }
                AudioCmd::Stop => {
                    if let Some(old) = sink.take() {
                        old.stop();
                    }
                    active_track = false;
                    duration_secs = 0.0;
                    if let Ok(mut g) = state.lock() {
                        g.has_track = false;
                        g.is_playing = false;
                        g.position_secs = 0.0;
                        g.duration_secs = 0.0;
                    }
                }
            },
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
        }

        // Periodic position & completion sync
        if let Some(ref s) = sink {
            if active_track && s.empty() {
                active_track = false;
                if let Ok(mut g) = state.lock() {
                    g.is_playing = false;
                    g.position_secs = duration_secs;
                    g.finished_counter = g.finished_counter.wrapping_add(1);
                }
            } else if active_track {
                let pos = s.get_pos().as_secs_f32();
                let playing = !s.is_paused();
                if let Ok(mut g) = state.lock() {
                    g.is_playing = playing;
                    g.position_secs = pos;
                    if duration_secs > 0.0 {
                        g.duration_secs = duration_secs;
                    }
                    g.volume = volume;
                }
            }
        }
    }
}
