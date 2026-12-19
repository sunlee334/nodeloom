use std::{
    collections::HashMap,
    env, fs,
    io::Write,
    time::{Duration, Instant},
};

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1000.0
}

fn id(record: &[u8]) -> u32 {
    u32::from_le_bytes(record[2..6].try_into().unwrap())
}

fn main() -> std::io::Result<()> {
    let args: Vec<String> = env::args().collect();
    let commands = fs::read(&args[1])?;
    let mut journal = fs::File::create_new(&args[2])?;
    let mut accepted = HashMap::new();
    let (mut receipt, mut cancel) = (Vec::new(), Vec::new());
    let mut storage = Duration::ZERO;
    let (mut duplicate, mut conflict) = (0, 0);
    let start = Instant::now();
    for record in commands.chunks_exact(2048) {
        let before = Instant::now();
        let run = id(record);
        if record[0] == 1 {
            if let Some(&rev) = accepted.get(&run) {
                if rev == record[1] {
                    duplicate += 1
                } else {
                    conflict += 1
                }
                continue;
            }
            accepted.insert(run, record[1]);
        }
        let writing = Instant::now();
        journal.write_all(record)?;
        journal.sync_all()?;
        storage += writing.elapsed();
        if record[0] == 1 {
            receipt.push(ms(before.elapsed()));
        }
        if record[0] == 2 {
            cancel.push(ms(before.elapsed()));
        }
    }
    let restarting = Instant::now();
    drop(journal);
    let bytes = fs::read(&args[2])?;
    let mut recovered = HashMap::new();
    for record in bytes.chunks_exact(2048) {
        recovered.insert(id(record), record[0]);
    }
    let end = Instant::now();
    let states: String = (0..recovered.len() as u32)
        .map(|i| (b'0' + recovered[&i]) as char)
        .collect();
    println!(
        r#"{{"ms":{},"recovery":{},"storage":{},"receipt":{receipt:?},"cancel":{cancel:?},"states":"{states}","duplicate":{duplicate},"conflict":{conflict}}}"#,
        ms(end - start),
        ms(end - restarting),
        ms(storage)
    );
    Ok(())
}

// Source read at 5023f79 with the new tools/perf/lang/probe.rs:12-14.
// id() receives 2048-byte records from tools/perf/compare.mjs:21-30.
// State and revision vary freely. The 32-bit little-endian ID occupies
// bytes 2 through 5 and the rest is zero-filled. No I/O or timing stubs.
#[cfg(kani)]
mod proofs {
    #[kani::proof]
    #[kani::unwind(8)]
    fn decode_id() {
        let input: u32 = kani::any();
        let mut record = [0; 2048];
        record[0] = kani::any();
        record[1] = kani::any();
        record[2..6].copy_from_slice(&input.to_le_bytes());
        assert_eq!(super::id(&record), input);
        kani::cover!(input == 0);
        kani::cover!(input == 511);
        kani::cover!(input == u32::MAX);
    }
}
