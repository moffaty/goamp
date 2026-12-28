package api

import (
	"crypto/subtle"
	"net"
	"net/http"
)

// LocalOnly refuses requests that did not come from a program on this computer
// talking to the node on purpose. A web page open in the browser can also send
// requests to 127.0.0.1: it always carries an Origin header, or, after DNS
// rebinding, a Host that is not a loopback address.
func LocalOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Origin") != "" || !isLoopbackHost(r.Host) {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// TokenHeader carries what only the app that started the node knows.
const TokenHeader = "X-Goamp-Token"

// withToken keeps out other programs of this computer: the API reads and writes
// files as the user. Whether the node runs is no secret.
func withToken(token string, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/health" && subtle.ConstantTimeCompare([]byte(r.Header.Get(TokenHeader)), []byte(token)) != 1 {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func isLoopbackHost(hostport string) bool {
	host, _, err := net.SplitHostPort(hostport)
	if err != nil {
		host = hostport
	}
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}
