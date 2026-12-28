#!/usr/bin/env python3
"""Optional whole-GPU sampler for test/power.mjs on Apple Silicon.

Read the private IOReport energy counter twice in a short-lived process.
Availability, units and channel names may vary between macOS versions.
"""
import ctypes as ct
import sys
import time

if sys.platform != "darwin":
    sys.exit("Apple GPU energy readings require macOS")

cf = ct.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
io = ct.CDLL("/usr/lib/libIOReport.dylib")
ptr = ct.c_void_p
utf8 = 0x08000100


def bind(lib, name, result, *args):
    func = getattr(lib, name)
    func.argtypes = args
    func.restype = result
    return func


def string(text):
    create = bind(cf, "CFStringCreateWithCString", ptr, ptr, ct.c_char_p, ct.c_uint)
    return create(None, text.encode(), utf8)


def label(channel, key):
    ref = bind(io, key, ptr, ptr)(channel)
    read = bind(cf, "CFStringGetCString", ct.c_bool, ptr, ptr, ct.c_long, ct.c_uint)
    buf = ct.create_string_buffer(256)
    if ref and read(ref, buf, len(buf), utf8):
        return buf.value.decode()
    return ""


def watts(seconds):
    copy = bind(io, "IOReportCopyChannelsInGroup", ptr, ptr, ptr, ptr, ptr, ptr)
    channels = copy(string("Energy Model"), None, None, None, None)
    if not channels:
        sys.exit("No Energy Model channels")
    subscribe = bind(io, "IOReportCreateSubscription", ptr, ptr, ptr, ptr, ptr, ptr)
    subscribed = ptr()
    sub = subscribe(None, channels, ct.byref(subscribed), None, None)
    if not sub:
        sys.exit("Cannot subscribe to IOReport")
    sample = bind(io, "IOReportCreateSamples", ptr, ptr, ptr, ptr)
    delta = bind(io, "IOReportCreateSamplesDelta", ptr, ptr, ptr, ptr)
    first = sample(sub, channels, None)
    start = time.monotonic()
    time.sleep(seconds)
    last = sample(sub, channels, None)
    elapsed = time.monotonic() - start
    if not first or not last:
        sys.exit("No energy sample")
    diff = delta(first, last, None)
    lookup = bind(cf, "CFDictionaryGetValue", ptr, ptr, ptr)
    rows = diff and lookup(diff, string("IOReportChannels"))
    if not rows:
        sys.exit("No energy readings")
    count = bind(cf, "CFArrayGetCount", ct.c_long, ptr)
    at = bind(cf, "CFArrayGetValueAtIndex", ptr, ptr, ct.c_long)
    read = bind(io, "IOReportSimpleGetIntegerValue", ct.c_int64, ptr, ptr)
    for i in range(count(rows)):
        channel = at(rows, i)
        if label(channel, "IOReportChannelGetChannelName") == "GPU Energy":
            if label(channel, "IOReportChannelGetUnitLabel") == "nJ":
                return read(channel, None) / 1e9 / elapsed
    sys.exit("No GPU Energy channel measured in nJ")


if __name__ == "__main__":
    print(watts(float(sys.argv[1])))
