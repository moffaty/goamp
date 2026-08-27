//! Base addresses for the external services the app talks to.
//!
//! Each has an environment override so the verification gate can point it at
//! a local stand, and each defaults to today's production value so no
//! variable being set — the production case — behaves exactly as before.

/// Resolves an external base address, preferring `var` over
/// `production_default`.
///
/// Under `cfg(test)` an unset variable is a hard error rather than a
/// fallback. A gate test that quietly reaches the real host may well pass,
/// and a false green is worse than a failure: it is indistinguishable from a
/// real pass and it silently makes the suite depend on someone else's
/// uptime.
pub fn resolve(var: &str, production_default: &str) -> String {
    if let Ok(v) = std::env::var(var) {
        return v;
    }

    #[cfg(test)]
    {
        panic!(
            "{var} must be set under test — the gate must never reach {production_default}. \
             Call `crate::verify::stand::ensure()` at the top of the test."
        );
    }

    #[cfg(not(test))]
    {
        production_default.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_set_variable_wins() {
        std::env::set_var("GOAMP_TEST_BASE_PROBE", "http://127.0.0.1:1");
        assert_eq!(
            resolve("GOAMP_TEST_BASE_PROBE", "https://example.invalid"),
            "http://127.0.0.1:1"
        );
    }

    /// The guard itself. `GOAMP_UNSET_PROBE` is set nowhere in the tree, so
    /// this test cannot race another test that sets a real override — which
    /// is exactly why it probes a variable of its own rather than a real one.
    #[test]
    #[should_panic(expected = "GOAMP_UNSET_PROBE must be set under test")]
    fn an_unset_variable_fails_instead_of_using_the_real_host() {
        resolve("GOAMP_UNSET_PROBE", "https://example.invalid");
    }
}
