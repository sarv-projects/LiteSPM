//go:build windows

package provider

import (
	"fmt"
	"os/exec"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

var (
	kernel32                     = syscall.NewLazyDLL("kernel32.dll")
	procCreateJobObjectW         = kernel32.NewProc("CreateJobObjectW")
	procSetInformationJobObject  = kernel32.NewProc("SetInformationJobObject")
	procAssignProcessToJobObject = kernel32.NewProc("AssignProcessToJobObject")
	procTerminateJobObject       = kernel32.NewProc("TerminateJobObject")

	// processJobs maps a provider PID to the job object that contains it and
	// every descendant it spawns. A job per provider is what makes killing one
	// provider a tree kill without touching its siblings: the old single
	// global job could only be terminated by exiting the daemon.
	jobMu       sync.Mutex
	processJobs = map[int]syscall.Handle{}
)

const (
	jobObjectExtendedLimitInformationClass = 9
	jobObjectLimitKillOnJobClose           = 0x2000

	processTerminate = 0x0001
	processSetQuota  = 0x0100
)

type jobObjectBasicLimitInformation struct {
	PerProcessUserTimeLimit int64
	PerJobUserTimeLimit     int64
	LimitFlags              uint32
	MinimumWorkingSetSize   uintptr
	MaximumWorkingSetSize   uintptr
	ActiveProcessLimit      uint32
	Affinity                uintptr
	PriorityClass           uint32
	SchedulingClass         uint32
}

type ioCounters struct {
	ReadOperationCount  uint64
	WriteOperationCount uint64
	OtherOperationCount uint64
	ReadTransferCount   uint64
	WriteTransferCount  uint64
	OtherTransferCount  uint64
}

type jobObjectExtendedLimitInformation struct {
	BasicLimitInformation jobObjectBasicLimitInformation
	IoInfo                ioCounters
	ProcessMemoryLimit    uintptr
	JobMemoryLimit        uintptr
	PeakProcessMemoryUsed uintptr
	PeakJobMemoryUsed     uintptr
}

// createJobObject creates a kill-on-close job. Closing the last handle (or the
// daemon exiting) kills every process still assigned to it, so an untracked
// provider cannot outlive the supervisor.
func createJobObject() (syscall.Handle, error) {
	hJob, _, err := procCreateJobObjectW.Call(0, 0)
	if hJob == 0 {
		return 0, fmt.Errorf("CreateJobObjectW failed: %w", err)
	}

	info := jobObjectExtendedLimitInformation{
		BasicLimitInformation: jobObjectBasicLimitInformation{
			LimitFlags: jobObjectLimitKillOnJobClose,
		},
	}
	ret, _, callErr := procSetInformationJobObject.Call(
		hJob,
		uintptr(jobObjectExtendedLimitInformationClass),
		uintptr(unsafe.Pointer(&info)),
		uintptr(unsafe.Sizeof(info)),
	)
	if ret == 0 {
		_ = syscall.CloseHandle(syscall.Handle(hJob))
		return 0, fmt.Errorf("SetInformationJobObject failed: %w", callErr)
	}
	return syscall.Handle(hJob), nil
}

func setupProcessIsolation(cmd *exec.Cmd) {
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	// On Windows, create in a new process group
	cmd.SysProcAttr.CreationFlags = syscall.CREATE_NEW_PROCESS_GROUP
}

func postStartProcessIsolation(cmd *exec.Cmd, h *ProviderHandle) error {
	if cmd == nil || cmd.Process == nil {
		return nil
	}

	hJob, err := createJobObject()
	if err != nil {
		return err
	}

	hProc, err := syscall.OpenProcess(processSetQuota|processTerminate, false, uint32(cmd.Process.Pid))
	if err != nil {
		_ = syscall.CloseHandle(hJob)
		return fmt.Errorf("OpenProcess failed: %w", err)
	}
	defer syscall.CloseHandle(hProc)

	ret, _, callErr := procAssignProcessToJobObject.Call(uintptr(hJob), uintptr(hProc))
	if ret == 0 {
		_ = syscall.CloseHandle(hJob)
		return fmt.Errorf("AssignProcessToJobObject failed: %w", callErr)
	}

	jobMu.Lock()
	processJobs[cmd.Process.Pid] = hJob
	jobMu.Unlock()
	return nil
}

// terminateProcessJob terminates the PID's job and releases its handle. It
// returns false when no job was recorded, so callers can fall back to killing
// the direct child.
func terminateProcessJob(pid int) bool {
	jobMu.Lock()
	job, ok := processJobs[pid]
	if ok {
		delete(processJobs, pid)
	}
	jobMu.Unlock()
	if !ok {
		return false
	}
	ret, _, _ := procTerminateJobObject.Call(uintptr(job), 1)
	_ = syscall.CloseHandle(job)
	return ret != 0
}

// releaseProcessJob closes a job after its direct child was reaped. Any
// descendants still alive are killed by KILL_ON_JOB_CLOSE, which is the
// zero-orphan contract the global job used to provide only at daemon exit.
func releaseProcessJob(pid int) {
	jobMu.Lock()
	job, ok := processJobs[pid]
	if ok {
		delete(processJobs, pid)
	}
	jobMu.Unlock()
	if ok {
		_ = syscall.CloseHandle(job)
	}
}

func killProcessTree(h *ProviderHandle, gracePeriod time.Duration) error {
	if h.Cmd == nil || h.Cmd.Process == nil {
		return nil
	}

	terminated := terminateProcessJob(h.PID)
	if !terminated {
		_ = h.Cmd.Process.Kill()
	}

	if h.waitDone == nil {
		time.Sleep(gracePeriod)
		if !terminated {
			_ = h.Cmd.Process.Kill()
		}
		return nil
	}

	select {
	case <-time.After(gracePeriod):
		// TerminateJobObject is asynchronous; the direct child may still be
		// unwinding. Kill it too, then wait for the single reaper to observe
		// the exit.
		_ = h.Cmd.Process.Kill()
		<-h.waitDone
	case <-h.waitDone:
	}
	return nil
}

// killGroupNow terminates the PID's whole job immediately.
func killGroupNow(pid int) {
	_ = terminateProcessJob(pid)
}
