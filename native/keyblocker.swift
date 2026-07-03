// Keyboard blocker helper for the posture app.
//
// Protocol (line-based over stdio):
//   stdin:  "block" | "unblock"
//   stdout: "ready" | "no-permission" | "auto-released"
//
// Fail-open by design: the CGEventTap dies with this process, so a crash of
// the parent app (which holds our stdin) always returns the keyboard.

import Cocoa
import CoreGraphics

let maxBlockSeconds: TimeInterval = 120

var blocking = false
var blockStartedAt: Date?
var tap: CFMachPort?

func emit(_ message: String) {
    print(message)
    fflush(stdout)
}

let callback: CGEventTapCallBack = { _, type, event, _ in
    if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput {
        if let tap = tap {
            CGEvent.tapEnable(tap: tap, enable: true)
        }
        return Unmanaged.passUnretained(event)
    }
    if blocking {
        if let startedAt = blockStartedAt, Date().timeIntervalSince(startedAt) > maxBlockSeconds {
            blocking = false
            blockStartedAt = nil
            emit("auto-released")
            return Unmanaged.passUnretained(event)
        }
        return nil
    }
    return Unmanaged.passUnretained(event)
}

// Prompt for Accessibility access if we don't have it, then wait until granted.
let promptKey = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
if !AXIsProcessTrustedWithOptions([promptKey: true] as CFDictionary) {
    emit("no-permission")
    while !AXIsProcessTrusted() {
        Thread.sleep(forTimeInterval: 5)
    }
}

let mask: CGEventMask =
    (1 << CGEventType.keyDown.rawValue) |
    (1 << CGEventType.keyUp.rawValue) |
    (1 << CGEventType.flagsChanged.rawValue)

// Permission can flip on mid-session (user toggles the checkbox); keep trying.
var createdTap: CFMachPort?
while createdTap == nil {
    createdTap = CGEvent.tapCreate(
        tap: .cgSessionEventTap,
        place: .headInsertEventTap,
        options: .defaultTap,
        eventsOfInterest: mask,
        callback: callback,
        userInfo: nil
    )
    if createdTap == nil {
        emit("no-permission")
        Thread.sleep(forTimeInterval: 5)
    }
}
tap = createdTap

let activeTap = createdTap!
let source = CFMachPortCreateRunLoopSource(kCFAllocatorDefault, activeTap, 0)
CFRunLoopAddSource(CFRunLoopGetCurrent(), source, .commonModes)
CGEvent.tapEnable(tap: activeTap, enable: true)
emit("ready")

// Read commands off stdin; exit when the parent closes the pipe.
DispatchQueue.global().async {
    while let line = readLine(strippingNewline: true) {
        switch line {
        case "block":
            blocking = true
            blockStartedAt = Date()
        case "unblock":
            blocking = false
            blockStartedAt = nil
        default:
            break
        }
    }
    exit(0)
}

CFRunLoopRun()
