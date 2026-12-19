package main

import (
	"encoding/binary"
	"encoding/json"
	"os"
	"time"
)

func check(err error) {
	if err != nil {
		panic(err)
	}
}

func ms(d time.Duration) float64 { return float64(d) / 1e6 }

func main() {
	const size = 2048
	commands, err := os.ReadFile(os.Args[1])
	check(err)
	journal := os.Args[2]
	f, err := os.OpenFile(journal, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	check(err)
	accepted := make(map[uint32]byte)
	var receipt, cancel []float64
	var storage time.Duration
	duplicate, conflict := 0, 0
	start := time.Now()
	for i := 0; i < len(commands); i += size {
		before := time.Now()
		record := commands[i : i+size]
		id := binary.LittleEndian.Uint32(record[2:])
		if record[0] == 1 {
			if rev, ok := accepted[id]; ok {
				if rev == record[1] {
					duplicate++
				} else {
					conflict++
				}
				continue
			}
			accepted[id] = record[1]
		}
		writing := time.Now()
		_, err = f.Write(record)
		check(err)
		check(f.Sync())
		storage += time.Since(writing)
		if record[0] == 1 {
			receipt = append(receipt, ms(time.Since(before)))
		}
		if record[0] == 2 {
			cancel = append(cancel, ms(time.Since(before)))
		}
	}
	restarting := time.Now()
	check(f.Close())
	bytes, err := os.ReadFile(journal)
	check(err)
	recovered := make(map[uint32]byte)
	for i := 0; i < len(bytes); i += size {
		recovered[binary.LittleEndian.Uint32(bytes[i+2:])] = bytes[i]
	}
	end := time.Now()
	states := make([]byte, len(recovered))
	for id, v := range recovered {
		states[id] = '0' + v
	}
	check(json.NewEncoder(os.Stdout).Encode(map[string]any{
		"ms": ms(end.Sub(start)), "recovery": ms(end.Sub(restarting)), "storage": ms(storage),
		"receipt": receipt, "cancel": cancel, "states": string(states),
		"duplicate": duplicate, "conflict": conflict,
	}))
}
