//! Looks into a file another person sent before GOAMP plays it. A broken or
//! hostile file meets a process of its own, with little time and memory:
//! `goamp --check-audio <path>` prints what the file is, or fails.

use lofty::file::{AudioFile, FileType, TaggedFileExt};
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::Path;
use std::time::Duration;

const FLAG: &str = "--check-audio";
const TIME: Duration = Duration::from_secs(5);
#[cfg(any(target_os = "linux", windows))]
const MEMORY: usize = 256 << 20;

#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub struct Checked {
    /// Seconds.
    pub duration: f64,
    /// The file extension that fits what is inside.
    pub format: String,
}

/// Does the check when the program was started for it. None: a usual start.
pub fn run_if_asked() -> Option<i32> {
    let mut args = std::env::args_os().skip(1);
    if args.next()? != FLAG {
        return None;
    }
    let path = args.next()?;
    Some(run(Path::new(&path)))
}

fn run(path: &Path) -> i32 {
    // Without the limits the file is not opened.
    let done = limit_memory()
        .and_then(|()| look(path))
        .and_then(|c| serde_json::to_string(&c).map_err(|e| e.to_string()));
    match done {
        Ok(text) => {
            println!("{text}");
            0
        }
        Err(e) => {
            eprintln!("{e}");
            1
        }
    }
}

/// `expected` is the duration that was promised, when one was.
pub async fn check(path: &Path, expected: Option<f64>) -> Result<Checked, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut cmd = tokio::process::Command::new(exe);
    cmd.arg(FLAG).arg(path);
    ask(cmd, expected).await
}

async fn ask(mut cmd: tokio::process::Command, expected: Option<f64>) -> Result<Checked, String> {
    cmd.stdin(std::process::Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let out = tokio::time::timeout(TIME, cmd.output())
        .await
        .map_err(|_| "the file takes too long to look into".to_string())?
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(format!(
            "not music: {}",
            String::from_utf8_lossy(&out.stderr)
                .trim()
                .chars()
                .take(200)
                .collect::<String>()
        ));
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let got: Checked = serde_json::from_str(text.lines().last().unwrap_or_default())
        .map_err(|e| format!("not music: {e}"))?;
    if !expected.is_none_or(|e| close(got.duration, e)) {
        return Err(format!(
            "another length than promised: {:.0} s",
            got.duration
        ));
    }
    Ok(got)
}

/// The same recording differs a little between encoders.
fn close(got: f64, promised: f64) -> bool {
    (got - promised).abs() <= (promised * 0.02).max(3.0)
}

fn look(path: &Path) -> Result<Checked, String> {
    let mut f = BufReader::new(File::open(path).map_err(|e| e.to_string())?);
    let mut start = [0u8; 4];
    f.read_exact(&mut start).map_err(|e| e.to_string())?;
    f.rewind().map_err(|e| e.to_string())?;
    // WebM, which lofty does not read, is what YouTube mostly gives.
    let (duration, format) = if start == [0x1A, 0x45, 0xDF, 0xA3] {
        (webm_duration(&mut f)?, "webm")
    } else {
        let file = lofty::probe::Probe::new(f)
            .guess_file_type()
            .map_err(|e| e.to_string())?
            .read()
            .map_err(|e| e.to_string())?;
        let format = match file.file_type() {
            FileType::Mpeg => "mp3",
            FileType::Mp4 => "m4a",
            FileType::Opus => "opus",
            FileType::Vorbis => "ogg",
            FileType::Wav => "wav",
            FileType::Aac => "aac",
            FileType::Flac => "flac",
            _ => return Err("not a format GOAMP plays".into()),
        };
        (file.properties().duration().as_secs_f64(), format)
    };
    if !duration.is_finite() || duration <= 0.0 {
        return Err("no sound inside".into());
    }
    Ok(Checked {
        duration,
        format: format.into(),
    })
}

const SEGMENT: u32 = 0x1853_8067;
const INFO: u32 = 0x1549_A966;
const TIMESTAMP_SCALE: u32 = 0x2A_D7B1;
const DURATION: u32 = 0x4489;
const TRACKS: u32 = 0x1654_AE6B;
const TRACK: u32 = 0xAE;
const TRACK_TYPE: u32 = 0x83;
const CLUSTER: u32 = 0x1F43_B675;

/// The duration of a WebM file that has sound and no picture. Its parts are an
/// id, a size and what is inside, one after another.
fn webm_duration<R: Read + Seek>(f: &mut R) -> Result<f64, String> {
    let (mut scale, mut duration, mut sound) = (1_000_000.0, None, false);
    // Every file has a handful of parts before the sound.
    for _ in 0..10_000 {
        if let (Some(d), true) = (duration, sound) {
            return Ok(d * scale / 1e9);
        }
        let id = read_id(f)?;
        let size = read_size(f)?;
        match id {
            SEGMENT | INFO | TRACKS | TRACK => {} // step inside
            CLUSTER => break,                     // the sound begins, all is said
            TIMESTAMP_SCALE => scale = read_number(f, size, false)?,
            DURATION => duration = Some(read_number(f, size, true)?),
            TRACK_TYPE => match read_number(f, size, false)? as u8 {
                2 => sound = true,
                _ => return Err("not only sound inside".into()),
            },
            _ => {
                let size = i64::try_from(size).map_err(|e| e.to_string())?;
                f.seek(SeekFrom::Current(size)).map_err(|e| e.to_string())?;
            }
        }
    }
    Err("no sound or no length inside".into())
}

fn read_byte<R: Read>(f: &mut R) -> Result<u8, String> {
    let mut b = [0u8; 1];
    f.read_exact(&mut b).map_err(|e| e.to_string())?;
    Ok(b[0])
}

/// The zeros before the first one tell how many bytes follow.
fn read_id<R: Read>(f: &mut R) -> Result<u32, String> {
    let first = read_byte(f)?;
    let more = first.leading_zeros();
    if more > 3 {
        return Err("a broken part".into());
    }
    (0..more).try_fold(u32::from(first), |id, _| {
        Ok(id << 8 | u32::from(read_byte(f)?))
    })
}

fn read_size<R: Read>(f: &mut R) -> Result<u64, String> {
    let first = read_byte(f)?;
    let more = first.leading_zeros();
    if more > 7 {
        return Err("a broken part".into());
    }
    let first = u64::from(first) & ((1u64 << (7 - more)) - 1);
    (0..more).try_fold(first, |n, _| Ok(n << 8 | u64::from(read_byte(f)?)))
}

fn read_number<R: Read>(f: &mut R, size: u64, float: bool) -> Result<f64, String> {
    if size > 8 {
        return Err("a broken number".into());
    }
    let mut n = 0u64;
    for _ in 0..size {
        n = n << 8 | u64::from(read_byte(f)?);
    }
    Ok(match (float, size) {
        (false, _) => n as f64,
        (true, 4) => f64::from(f32::from_bits(n as u32)),
        (true, 8) => f64::from_bits(n),
        (true, _) => return Err("a broken number".into()),
    })
}

/// What this process may still take. A program with a window has much mapped
/// from the start, so the limit counts from what is there.
#[cfg(target_os = "linux")]
fn limit_memory() -> Result<(), String> {
    let has = std::fs::read_to_string("/proc/self/statm").map_err(|e| e.to_string())?;
    let pages: usize = has
        .split(' ')
        .next()
        .and_then(|n| n.parse().ok())
        .ok_or("no memory size")?;
    // SAFETY: plain calls, the struct lives through the second one.
    unsafe {
        let page = libc::sysconf(libc::_SC_PAGESIZE) as usize;
        let most = (pages * page + MEMORY) as libc::rlim_t;
        let limit = libc::rlimit {
            rlim_cur: most,
            rlim_max: most,
        };
        if libc::setrlimit(libc::RLIMIT_AS, &limit) != 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
    }
    Ok(())
}

#[cfg(windows)]
fn limit_memory() -> Result<(), String> {
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_PROCESS_MEMORY,
    };
    use windows::Win32::System::Threading::GetCurrentProcess;
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_PROCESS_MEMORY;
    limits.ProcessMemoryLimit = MEMORY;
    // SAFETY: plain calls; the job is not closed, it lasts as long as we do.
    unsafe {
        let job =
            CreateJobObjectW(None, windows::core::PCWSTR::null()).map_err(|e| e.to_string())?;
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            std::ptr::from_ref(&limits).cast(),
            size_of_val(&limits) as u32,
        )
        .map_err(|e| e.to_string())?;
        AssignProcessToJobObject(job, GetCurrentProcess()).map_err(|e| e.to_string())
    }
}

/// macOS keeps no such limit. A file that eats memory has 5 seconds for it.
#[cfg(not(any(target_os = "linux", windows)))]
fn limit_memory() -> Result<(), String> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn file(name: &str, bytes: &[u8]) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("goamp-check-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(name);
        std::fs::write(&path, bytes).unwrap();
        path
    }

    fn wav(seconds: u32) -> Vec<u8> {
        let size = 8000 * seconds;
        let mut b = b"RIFF".to_vec();
        b.extend((36 + size).to_le_bytes());
        b.extend(b"WAVEfmt ");
        b.extend(16u32.to_le_bytes());
        b.extend([1, 0, 1, 0]);
        b.extend(8000u32.to_le_bytes());
        b.extend(8000u32.to_le_bytes());
        b.extend([1, 0, 8, 0]);
        b.extend(b"data");
        b.extend(size.to_le_bytes());
        b.resize(b.len() + size as usize, 128);
        b
    }

    fn part(id: &[u8], body: &[u8]) -> Vec<u8> {
        let mut b = id.to_vec();
        b.push(0x40 | (body.len() >> 8) as u8);
        b.push(body.len() as u8);
        b.extend(body);
        b
    }

    /// `kind` 2 is sound, 1 is a picture.
    fn webm(kind: u8) -> Vec<u8> {
        let info = [
            part(&[0x2A, 0xD7, 0xB1], &1_000_000u32.to_be_bytes()),
            part(&[0x44, 0x89], &12_500f64.to_be_bytes()),
        ]
        .concat();
        let tracks = part(&[0xAE], &part(&[0x83], &[kind]));
        let inside = [
            part(&[0xEC], &[0; 30]),
            part(&[0x15, 0x49, 0xA9, 0x66], &info),
            part(&[0x16, 0x54, 0xAE, 0x6B], &tracks),
        ]
        .concat();
        let mut b = part(&[0x1A, 0x45, 0xDF, 0xA3], &[]);
        // The size of the whole is often not known.
        b.extend([0x18, 0x53, 0x80, 0x67, 0x01]);
        b.extend([0xFF; 7]);
        b.extend(inside);
        b
    }

    #[test]
    fn reads_what_people_have() {
        let w = look(&file("a.bin", &wav(4))).unwrap();
        assert_eq!((w.duration, w.format.as_str()), (4.0, "wav"));
        let w = look(&file("a.bin", &webm(2))).unwrap();
        assert_eq!((w.duration, w.format.as_str()), (12.5, "webm"));
        let mp3 = include_bytes!("../../e2e/fixtures/tone.mp3");
        assert_eq!(look(&file("a.bin", mp3)).unwrap().format, "mp3");
    }

    #[test]
    fn refuses_what_is_not_music() {
        for (why, bytes) in [
            ("text", b"just some text that is not music at all".to_vec()),
            ("empty", vec![]),
            ("video", webm(1)),
            ("silence", wav(0)),
            ("only a start", vec![0x1A, 0x45, 0xDF, 0xA3]),
            ("zeros", [&[0x1A, 0x45, 0xDF, 0xA3][..], &[0; 200]].concat()),
        ] {
            assert!(look(&file("a.webm", &bytes)).is_err(), "{why}");
        }
        let whole = webm(2);
        for cut in 0..whole.len() - 1 {
            // Never a panic, however it ends.
            let _ = look(&file("a.webm", &whole[..cut]));
        }
    }

    /// The other side of the check: this test program started once more.
    #[test]
    fn helper() {
        match std::env::var("GOAMP_CHECK").as_deref() {
            Ok("hang") => std::thread::sleep(Duration::from_secs(60)),
            Ok("eat") => {
                limit_memory().unwrap();
                let mut all = Vec::new();
                for _ in 0..64 {
                    all.push(vec![1u8; 16 << 20]);
                }
                println!("{}", all.len());
                std::process::exit(0);
            }
            Ok(path) => std::process::exit(run(Path::new(path))),
            Err(_) => {}
        }
    }

    fn again(what: &std::ffi::OsStr) -> tokio::process::Command {
        let mut cmd = tokio::process::Command::new(std::env::current_exe().unwrap());
        cmd.args(["--exact", "audio_check::tests::helper", "--nocapture"])
            .env("GOAMP_CHECK", what);
        cmd
    }

    #[tokio::test]
    async fn the_other_process_answers() {
        let music = file("a.webm", &webm(2));
        let got = ask(again(music.as_os_str()), None).await.unwrap();
        assert_eq!(got.duration, 12.5);
        ask(again(music.as_os_str()), Some(14.0)).await.unwrap();
        let e = ask(again(music.as_os_str()), Some(200.0))
            .await
            .unwrap_err();
        assert!(e.contains("another length"), "{e}");
        let text = file("a.webm", b"just some text");
        let e = ask(again(text.as_os_str()), None).await.unwrap_err();
        assert!(e.contains("not music"), "{e}");
    }

    #[tokio::test]
    async fn a_file_that_hangs_the_check_is_given_up() {
        let began = std::time::Instant::now();
        assert!(ask(again("hang".as_ref()), None).await.is_err());
        assert!(began.elapsed() < TIME + Duration::from_secs(2));
    }

    #[cfg(any(target_os = "linux", windows))]
    #[tokio::test]
    async fn the_check_cannot_take_all_memory() {
        let out = again("eat".as_ref()).output().await.unwrap();
        assert!(!out.status.success(), "1 GB was given");
    }

    #[test]
    fn a_little_difference_in_length_is_usual() {
        assert!(close(203.0, 200.0) && close(197.0, 200.0));
        assert!(!close(205.0, 200.0));
        assert!(close(3636.0, 3600.0) && !close(3700.0, 3600.0));
    }
}
