package unicodeguard

import "testing"

func TestValidUTF8RejectsOverlongAndSurrogates(t *testing.T) {
	cases := map[string][]byte{
		"overlong slash":    {'{', 0xC0, 0xAF, '}'},
		"overlong NUL":      {0xC0, 0x80},
		"3-byte overlong":   {0xE0, 0x80, 0xAF},
		"encoded surrogate": {0xED, 0xA0, 0x80},
		"above U+10FFFF":    {0xF4, 0x90, 0x80, 0x80},
		"truncated":         {0xE2, 0x82},
	}
	for name, b := range cases {
		if ValidUTF8(b) {
			t.Errorf("%s: expected invalid UTF-8", name)
		}
	}
	if !ValidUTF8([]byte(`{"email":"josé@uptc.edu.co"}`)) {
		t.Error("valid UTF-8 rejected")
	}
}

func TestCanonicalEmail(t *testing.T) {
	ok := map[string]string{
		"Ana.Perez@UPTC.edu.co":     "ana.perez@uptc.edu.co",
		"ana+lunch@uptc.edu.co":     "ana+lunch@uptc.edu.co",
		"ana@bücher.de":             "ana@xn--bcher-kva.de",
		"juan_2026@mail.example.co": "juan_2026@mail.example.co",
	}
	for in, want := range ok {
		got, v := CanonicalEmail(in, nil)
		if v != nil {
			t.Errorf("%q rejected: %v", in, v)
			continue
		}
		if got != want {
			t.Errorf("%q: got %q want %q", in, got, want)
		}
	}

	rejected := map[string]bool{ // value = expected Unicode flag
		"ªdmin@ejemplo.com":           true, // NFKC collision: ª → a
		"ａdmin@ejemplo.com":           true, // full-width a
		"admin@ｅjemplo.com":           true, // full-width in domain
		"аdmin@ejemplo.com":           true, // Cyrillic а in local part (homograph)
		"admin@аpple.com":             true, // Cyrillic а in domain imitating apple.com
		"admin@pаypal.com":            true, // mixed Latin + Cyrillic label
		"ad​min@ejemplo.com":          true, // zero-width space
		"admin‮@ejemplo.com":          true, // right-to-left override
		"admin\U000E0041@ejemplo.com": true, // tag character (ASCII smuggling)
		"admin\x00@ejemplo.com":       true, // NUL
		"café@ejemplo.com":           true, // decomposed (NFD) accent
		"admin️@ejemplo.com":          true, // variation selector
		"admin @ejemplo.com":          true, // space
		"admin@@ejemplo.com":          false,
		"admin@localhost":             false,
		".admin@ejemplo.com":          false,
		"ad..min@ejemplo.com":         false,
		"":                            false,
	}
	for in, wantUnicode := range rejected {
		if _, v := CanonicalEmail(in, nil); v == nil {
			t.Errorf("%q accepted, expected rejection", in)
		} else if v.Unicode != wantUnicode {
			t.Errorf("%q: Unicode flag = %v, want %v (%s)", in, v.Unicode, wantUnicode, v.Issue)
		}
	}
}

func TestCanonicalEmailAllowedDomains(t *testing.T) {
	if _, v := CanonicalEmail("ana@uptc.edu.co", []string{"uptc.edu.co"}); v != nil {
		t.Fatalf("allowed domain rejected: %v", v)
	}
	if _, v := CanonicalEmail("ana@gmail.com", []string{"uptc.edu.co"}); v == nil {
		t.Fatal("domain outside allow-list accepted")
	}
}

func TestEmailSkeletonDetectsLookAlikes(t *testing.T) {
	pairs := [][2]string{
		{"modern@uptc.edu.co", "rnodern@uptc.edu.co"}, // rn ↔ m
		{"paypal@uptc.edu.co", "paypa1@uptc.edu.co"},  // l ↔ 1
		{"john@uptc.edu.co", "j0hn@uptc.edu.co"},      // o ↔ 0
	}
	for _, p := range pairs {
		if EmailSkeleton(p[0]) != EmailSkeleton(p[1]) {
			t.Errorf("%q and %q should share a skeleton", p[0], p[1])
		}
	}
	if EmailSkeleton("ana@uptc.edu.co") == EmailSkeleton("eva@uptc.edu.co") {
		t.Error("different names produced the same skeleton")
	}
}

func TestDisplayName(t *testing.T) {
	for _, in := range []string{"Ana María Pérez", "Jean-Luc O'Neill", "Zoë Ñúñez", "José"} {
		if _, v := DisplayName(in); v != nil {
			t.Errorf("%q rejected: %v", in, v)
		}
	}
	if got, v := DisplayName("José"); v != nil || got != "José" {
		t.Errorf("NFD name should be composed to NFC, got %q %v", got, v)
	}
	for _, in := range []string{"Аna Pérez", "Ana‍Pérez", "Ana  Pérez", "ﬁona", "Ana<script>", "A", "Ana‮Pérez"} {
		if _, v := DisplayName(in); v == nil {
			t.Errorf("%q accepted, expected rejection", in)
		}
	}
}

func TestPassword(t *testing.T) {
	for _, in := range []string{"Cafeteria2026!", "contraseña segura", "日本語のパスワード"} {
		if v := Password(in); v != nil {
			t.Errorf("%q rejected: %v", in, v)
		}
	}
	for _, in := range []string{"short", "pass word123", "pass​word123", "clave\x07segura", "contraseña123"} {
		if v := Password(in); v == nil {
			t.Errorf("%q accepted, expected rejection", in)
		}
	}
}
