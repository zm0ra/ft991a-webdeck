// SPDX-License-Identifier: GPL-3.0-only
//go:build js && wasm

package main

import (
	"bytes"
	"encoding/json"
	"ft991a-webdeck/core"
	"io"
	"syscall/js"
)

func main() {
	engine := core.NewEngine()
	call := js.FuncOf(func(this js.Value, args []js.Value) (value any) {
		q := core.Request{}
		respond := func(r core.Response, data []byte) js.Value {
			head, _ := json.Marshal(r)
			out := js.Global().Get("Object").New()
			out.Set("header", string(head))
			buf := js.Global().Get("Uint8Array").New(len(data))
			js.CopyBytesToJS(buf, data)
			out.Set("data", buf)
			return out
		}
		bad := func(code, message string) js.Value {
			return respond(core.Response{ABIVersion: core.ABIVersion, RequestID: q.RequestID, OperationID: q.OperationID, Epoch: q.Epoch, Generation: q.Generation, Status: "error", Error: &core.Failure{Code: code, Message: message}}, nil)
		}
		defer func() {
			if recover() != nil {
				engine = core.NewEngine()
				value = bad("INTERNAL", "DSP state reset after failure; explicit context reset required")
			}
		}()
		if len(args) != 2 || args[0].Type() != js.TypeString || !args[1].InstanceOf(js.Global().Get("Uint8Array")) {
			return bad("INVALID_ARGUMENT", "Expected header JSON and Uint8Array")
		}
		header := args[0].String()
		if len(header) > 8192 {
			return bad("RESOURCE_LIMIT", "Header too large")
		}
		dec := json.NewDecoder(bytes.NewBufferString(header))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&q); err != nil {
			return bad("INVALID_ARGUMENT", "Invalid header")
		}
		if err := dec.Decode(&struct{}{}); err != io.EOF {
			return bad("INVALID_ARGUMENT", "Trailing header data")
		}
		size := args[1].Get("byteLength").Int()
		if size > core.MaxPNGBytes {
			return bad("RESOURCE_LIMIT", "Binary payload too large")
		}
		data := make([]byte, size)
		js.CopyBytesToGo(data, args[1])
		r, out := engine.Process(q, data)
		return respond(r, out)
	})
	js.Global().Set("__webDeckModemCall", call)
	select {}
}
