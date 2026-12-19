//go:build windows

package provider

import (
	"os/exec"
	"testing"
	"time"
)

// The provider stop path must terminate the job object, not only the direct
// child: a Node/npx provider that spawned a language server would otherwise
// leave the server running after LiteSPM reports the provider stopped.
func TestKillProcessTreeTerminatesJobChild(t *testing.T) {
	cmd := exec.Command("cmd.exe", "/c", "ping -n 30 127.0.0.1")
	setupProcessIsolation(cmd)
	if err := cmd.Start(); err != nil {
		t.Fatalf("start child: %v", err)
	}
	done := make(chan struct{})
	h := &ProviderHandle{PID: cmd.Process.Pid, Cmd: cmd, waitDone: done}
	if err := postStartProcessIsolation(cmd, h); err != nil {
		_ = cmd.Process.Kill()
		_, _ = cmd.Process.Wait()
		t.Fatalf("assign job: %v", err)
	}
	go func() {
		_ = cmd.Wait()
		close(done)
	}()

	if err := killProcessTree(h, 100*time.Millisecond); err != nil {
		t.Fatalf("killProcessTree: %v", err)
	}
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("job termination did not end the child process")
	}
}
