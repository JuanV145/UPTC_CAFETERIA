package ratelimit

import (
	"testing"
	"time"
)

func TestLimiterBlocksAfterBurstAndRecovers(t *testing.T) {
	clock := time.Date(2026, 11, 19, 12, 0, 0, 0, time.UTC)
	l := New(6, 2) // one token every 10 s, burst of 2
	l.now = func() time.Time { return clock }

	for i := 0; i < 2; i++ {
		if ok, _ := l.Allow("ip:1.2.3.4"); !ok {
			t.Fatalf("request %d inside burst was blocked", i+1)
		}
	}
	ok, wait := l.Allow("ip:1.2.3.4")
	if ok || wait <= 0 {
		t.Fatalf("third request should be limited, got ok=%v wait=%v", ok, wait)
	}
	if ok, _ := l.Allow("ip:5.6.7.8"); !ok {
		t.Fatal("keys must be independent")
	}

	clock = clock.Add(10 * time.Second)
	if ok, _ := l.Allow("ip:1.2.3.4"); !ok {
		t.Fatal("token should be refilled after the interval")
	}
}
