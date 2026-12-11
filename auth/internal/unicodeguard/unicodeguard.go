// Package unicodeguard validates and canonicalizes user-supplied identifiers before they reach
// Keycloak or PostgreSQL. It defends against four classes of Unicode attacks:
//
//   - Unicode smuggling / bypass: malformed or overlong UTF-8, invisible format characters
//     (zero-width, bidi overrides, tag characters), control characters and noncharacters.
//   - Normalization collisions: strings that change under NFKC (for example "ªdmin" → "admin")
//     are rejected instead of being silently normalized, so two inputs can never become one account.
//   - Homograph (IDN) attacks: e-mail local parts are ASCII-only, domains go through IDNA and every
//     non-ASCII label must use a single script and must not imitate an ASCII name.
//   - Canonicalization mismatch: one canonical form is produced here and passed byte-for-byte to
//     Keycloak and PostgreSQL, so no layer has to normalize again.
package unicodeguard

import (
	"fmt"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/mtibben/confusables"
	"golang.org/x/net/idna"
	"golang.org/x/text/secure/precis"
	"golang.org/x/text/unicode/norm"
)

// Violation describes why a field was rejected. Unicode reports whether the cause is a Unicode
// attack pattern (mapped to the UNICODE_REJECTED error code) or a plain format problem.
type Violation struct {
	Field   string
	Issue   string
	Unicode bool
}

func (v *Violation) Error() string { return v.Field + ": " + v.Issue }

func unicodeViolation(field, issue string) *Violation {
	return &Violation{Field: field, Issue: issue, Unicode: true}
}

func formatViolation(field, issue string) *Violation {
	return &Violation{Field: field, Issue: issue}
}

// ValidUTF8 reports whether b is well-formed UTF-8. Go's decoder rejects overlong encodings
// (e.g. C0 AF for "/"), encoded surrogates and code points above U+10FFFF, so this check must
// run on the raw request body *before* JSON decoding, which would otherwise replace them with U+FFFD.
func ValidUTF8(b []byte) bool {
	return utf8.Valid(b)
}

// forbidden reports runes that have no legitimate place in identifiers, names or passwords.
func forbidden(r rune) bool {
	switch {
	case r == utf8.RuneError:
		return true
	case unicode.IsControl(r): // C0, C1 and DEL, including NUL
		return true
	case unicode.Is(unicode.Cf, r): // zero-width chars, bidi overrides, BOM, soft hyphen, tag characters
		return true
	case unicode.Is(unicode.Co, r) || unicode.Is(unicode.Cs, r): // private use, surrogates
		return true
	case unicode.In(r, unicode.Zl, unicode.Zp):
		return true
	case unicode.Is(unicode.Variation_Selector, r), r == '͏': // variation selectors, combining grapheme joiner
		return true
	case r == 'ᅟ' || r == 'ᅠ' || r == 'ㅤ' || r == 'ﾠ': // Hangul fillers render as blanks
		return true
	case isNoncharacter(r):
		return true
	case !assigned(r):
		return true
	}
	return false
}

func isNoncharacter(r rune) bool {
	return (r >= 0xFDD0 && r <= 0xFDEF) || r&0xFFFE == 0xFFFE
}

func assigned(r rune) bool {
	return unicode.In(r, unicode.L, unicode.M, unicode.N, unicode.P, unicode.S, unicode.Zs, unicode.Cc, unicode.Cf, unicode.Co)
}

// checkRunes rejects forbidden runes and, when allowSpace is false, any whitespace.
// Only the ASCII space is accepted as a separator; exotic spaces (NBSP, ideographic space...) are rejected.
func checkRunes(field, s string, allowSpace bool) *Violation {
	if !utf8.ValidString(s) {
		return unicodeViolation(field, "contains malformed UTF-8")
	}
	for _, r := range s {
		if forbidden(r) {
			return unicodeViolation(field, "contains invisible, control or unassigned characters (U+"+hex(r)+")")
		}
		if unicode.IsSpace(r) && (!allowSpace || r != ' ') {
			return unicodeViolation(field, "contains a whitespace character that is not allowed (U+"+hex(r)+")")
		}
	}
	return nil
}

func hex(r rune) string {
	return fmt.Sprintf("%04X", r)
}

// stable rejects strings that change under NFC or NFKC. Rejecting (instead of normalizing) is what
// prevents collisions: "ªdmin@x.co" is refused rather than becoming "admin@x.co".
func stable(field, s string) *Violation {
	if !norm.NFC.IsNormalString(s) {
		return unicodeViolation(field, "is not in Unicode NFC form; send precomposed characters")
	}
	if !norm.NFKC.IsNormalString(s) {
		return unicodeViolation(field, "contains compatibility characters (e.g. ª, ﬁ, full-width or superscript letters) that would collide with another value after normalization")
	}
	return nil
}

var (
	localPartPattern = regexp.MustCompile(`^[A-Za-z0-9._%+-]{1,64}$`)
	tldPattern       = regexp.MustCompile(`^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$`)
	idnaProfile      = idna.New(
		idna.ValidateForRegistration(),
		idna.BidiRule(),
		idna.StrictDomainName(true),
	)
)

// CanonicalEmail validates an e-mail address and returns its canonical form:
// ASCII lower-case local part, "@", and the ASCII (Punycode) form of the domain.
// allowedDomains, when not empty, restricts the domain (compared in its ASCII form).
func CanonicalEmail(raw string, allowedDomains []string) (string, *Violation) {
	const field = "email"
	if raw == "" {
		return "", formatViolation(field, "is required")
	}
	if len(raw) > 254 {
		return "", formatViolation(field, "must be at most 254 bytes")
	}
	if v := checkRunes(field, raw, false); v != nil {
		return "", v
	}
	if v := stable(field, raw); v != nil {
		return "", v
	}
	if strings.Count(raw, "@") != 1 {
		return "", formatViolation(field, "must contain exactly one @")
	}
	at := strings.IndexByte(raw, '@')
	local, domain := raw[:at], raw[at+1:]

	if !isASCII(local) {
		return "", unicodeViolation(field, "local part must use ASCII characters only (prevents homograph look-alikes)")
	}
	if !localPartPattern.MatchString(local) || strings.HasPrefix(local, ".") || strings.HasSuffix(local, ".") || strings.Contains(local, "..") {
		return "", formatViolation(field, "local part may contain letters, digits and . _ % + - (no leading, trailing or double dots)")
	}

	unicodeDomain := strings.ToLower(domain)
	for _, label := range strings.Split(unicodeDomain, ".") {
		if isASCII(label) {
			continue
		}
		if !singleScript(label) {
			return "", unicodeViolation(field, "domain label \""+label+"\" mixes writing systems (possible homograph attack)")
		}
		if isASCII(confusables.Skeleton(label)) {
			return "", unicodeViolation(field, "domain label \""+label+"\" imitates an ASCII name (homograph attack)")
		}
	}
	asciiDomain, err := idnaProfile.ToASCII(unicodeDomain)
	if err != nil {
		return "", formatViolation(field, "domain is not a valid internationalized domain name")
	}
	labels := strings.Split(asciiDomain, ".")
	if len(labels) < 2 || !tldPattern.MatchString(labels[len(labels)-1]) {
		return "", formatViolation(field, "domain must be a fully qualified name such as uptc.edu.co")
	}
	if len(allowedDomains) > 0 && !contains(allowedDomains, asciiDomain) {
		return "", formatViolation(field, "domain is not allowed for self-registration")
	}
	return strings.ToLower(local) + "@" + asciiDomain, nil
}

// EmailSkeleton returns the UTS #39 confusable skeleton of a canonical e-mail. Two addresses with the
// same skeleton look identical to a human ("rn" vs "m", "0" vs "o"), so only one of them may register.
func EmailSkeleton(canonical string) string {
	at := strings.LastIndexByte(canonical, '@')
	if at < 0 {
		return confusables.Skeleton(canonical)
	}
	domain, err := idna.ToUnicode(canonical[at+1:])
	if err != nil {
		domain = canonical[at+1:]
	}
	return strings.ToLower(confusables.Skeleton(canonical[:at]) + "@" + confusables.Skeleton(domain))
}

// DisplayName validates a person's name. It accepts letters of a single script (accents allowed),
// combining marks, ASCII spaces, apostrophes, hyphens and periods, and returns it in NFC form.
func DisplayName(raw string) (string, *Violation) {
	const field = "fullName"
	name := strings.Trim(raw, " ")
	if v := checkRunes(field, name, true); v != nil {
		return "", v
	}
	name = norm.NFC.String(name) // canonical equivalence only: visually identical, never merges distinct names
	if !norm.NFKC.IsNormalString(name) {
		return "", unicodeViolation(field, "contains compatibility characters (ligatures, full-width or superscript letters)")
	}
	length := utf8.RuneCountInString(name)
	if length < 2 || length > 80 {
		return "", formatViolation(field, "must be between 2 and 80 characters")
	}
	if strings.Contains(name, "  ") {
		return "", formatViolation(field, "must not contain consecutive spaces")
	}
	prevLetter := false
	for _, r := range name {
		switch {
		case unicode.IsLetter(r):
			prevLetter = true
		case unicode.Is(unicode.M, r):
			if !prevLetter {
				return "", unicodeViolation(field, "combining marks must follow a letter")
			}
		case r == ' ' || r == '\'' || r == '-' || r == '.' || r == '’':
			prevLetter = false
		default:
			return "", formatViolation(field, "may contain only letters, spaces, apostrophes, hyphens and periods")
		}
	}
	if !singleScript(name) {
		return "", unicodeViolation(field, "mixes writing systems (possible impersonation)")
	}
	return name, nil
}

// Password checks that a password can be compared byte-for-byte by every layer: it must already be
// in the PRECIS OpaqueString form (RFC 8265: NFC, no control characters, ASCII spaces only), so a
// password typed on the Keycloak login page and one sent to the API are the same bytes.
func Password(raw string) *Violation {
	const field = "password"
	if v := checkRunes(field, raw, true); v != nil {
		return v
	}
	length := utf8.RuneCountInString(raw)
	if length < 8 || length > 128 {
		return formatViolation(field, "must be between 8 and 128 characters")
	}
	out, err := precis.OpaqueString.String(raw)
	if err != nil || out != raw {
		return unicodeViolation(field, "is not in canonical PRECIS OpaqueString form (RFC 8265)")
	}
	return nil
}

// scripts lists the writing systems recognised by singleScript.
var scripts = map[string]*unicode.RangeTable{
	"Latin": unicode.Latin, "Cyrillic": unicode.Cyrillic, "Greek": unicode.Greek, "Armenian": unicode.Armenian,
	"Georgian": unicode.Georgian, "Arabic": unicode.Arabic, "Hebrew": unicode.Hebrew, "Devanagari": unicode.Devanagari,
	"Thai": unicode.Thai, "Han": unicode.Han, "Hiragana": unicode.Hiragana, "Katakana": unicode.Katakana,
	"Hangul": unicode.Hangul, "Bopomofo": unicode.Bopomofo,
}

// allowedMixes are the multi-script combinations permitted by the UTS #39 "highly restrictive" profile.
var allowedMixes = []map[string]bool{
	{"Latin": true, "Han": true, "Hiragana": true, "Katakana": true},
	{"Latin": true, "Han": true, "Bopomofo": true},
	{"Latin": true, "Han": true, "Hangul": true},
}

// singleScript reports whether the letters of s belong to one script (Common and Inherited
// characters such as digits, hyphens and combining marks are ignored) or to an allowed CJK mix.
func singleScript(s string) bool {
	seen := map[string]bool{}
	for _, r := range s {
		if !unicode.IsLetter(r) {
			continue
		}
		found := false
		for name, table := range scripts {
			if unicode.Is(table, r) {
				seen[name] = true
				found = true
				break
			}
		}
		if !found {
			return false
		}
	}
	if len(seen) <= 1 {
		return true
	}
	for _, mix := range allowedMixes {
		ok := true
		for name := range seen {
			if !mix[name] {
				ok = false
				break
			}
		}
		if ok {
			return true
		}
	}
	return false
}

func isASCII(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] >= utf8.RuneSelf {
			return false
		}
	}
	return true
}

func contains(list []string, v string) bool {
	for _, item := range list {
		if item == v {
			return true
		}
	}
	return false
}
