package main

import (
	"net"
	"testing"
)

func TestListenTakesAFreePortWhenTheUsualOneIsBusy(t *testing.T) {
	first, err := listen(0)
	if err != nil {
		t.Fatal(err)
	}
	defer first.Close()
	busy := first.Addr().(*net.TCPAddr).Port
	second, err := listen(busy)
	if err != nil {
		t.Fatal(err)
	}
	defer second.Close()
	if got := second.Addr().(*net.TCPAddr).Port; got == busy || got == 0 {
		t.Fatalf("got port %d, busy is %d", got, busy)
	}
}
