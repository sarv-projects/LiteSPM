//go:build windows

package main

import (
	"os"
	"syscall"
	"unsafe"
)

func init() {
	enableWindowsVT(os.Stdout)
	enableWindowsVT(os.Stderr)
}

func enableWindowsVT(f *os.File) {
	if f == nil {
		return
	}
	const enableVirtualTerminalProcessing = 0x0004
	kernel32 := syscall.NewLazyDLL("kernel32.dll")
	getConsoleMode := kernel32.NewProc("GetConsoleMode")
	setConsoleMode := kernel32.NewProc("SetConsoleMode")
	var mode uint32
	h := f.Fd()
	r1, _, _ := getConsoleMode.Call(h, uintptr(unsafe.Pointer(&mode)))
	if r1 == 0 {
		return
	}
	if mode&enableVirtualTerminalProcessing == 0 {
		_, _, _ = setConsoleMode.Call(h, uintptr(mode|enableVirtualTerminalProcessing))
	}
}

// openConsoleInput attempts to open the Windows console input buffer device CONIN$.
// When PowerShell 5.1 runs npm-installed wrapper scripts or npx, stdin is often
// redirected to a pipe ($input | ...), but CONIN$ remains accessible if the process
// is running inside an interactive console window.
func openConsoleInput() (*os.File, error) {
	// Open with O_RDWR so SetConsoleMode (e.g. for raw terminal input in huh) succeeds.
	f, err := os.OpenFile("CONIN$", os.O_RDWR, 0)
	if err == nil {
		return f, nil
	}
	// Fall back to read-only if read-write fails.
	return os.Open("CONIN$")
}
