function layout(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <style>
      body { font-family: system-ui, sans-serif; max-width: 28rem; margin: 3rem auto; padding: 0 1rem; color: #111; }
      label { display: block; margin: 0.75rem 0 0.25rem; font-weight: 600; }
      input { width: 100%; padding: 0.5rem; box-sizing: border-box; }
      button { margin-top: 1rem; margin-right: 0.5rem; padding: 0.5rem 0.9rem; }
      button:disabled { opacity: 0.6; }
      .muted { color: #555; font-size: 0.9rem; }
      .error { color: #a40000; white-space: pre-wrap; }
    </style>
  </head>
  <body>
    ${body}
  </body>
</html>`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const oauthScript = `
function stripQuestion(search) {
  return search && search.charAt(0) === "?" ? search.slice(1) : (search || "");
}
function oauthQueryFromPage() {
  var fromLocation = stripQuestion(window.location.search);
  if (fromLocation.indexOf("sig=") !== -1) return fromLocation;
  var field = document.getElementById("oauth_query");
  if (field && field.value) return field.value;
  return fromLocation;
}
function parseBody(text) {
  try { return JSON.parse(text); } catch (e) { return null; }
}
function parseError(res, text) {
  var data = parseBody(text);
  if (data && typeof data.message === "string") return data.message;
  if (data && data.error_description) return data.error_description;
  if (data && data.error && typeof data.error.message === "string") return data.error.message;
  if (data && typeof data.error === "string") return data.error;
  return text || ("Request failed (" + res.status + ")");
}
function asRedirectUrl(value) {
  if (typeof value !== "string") return null;
  var trimmed = value.trim();
  if (!trimmed || trimmed === "undefined" || trimmed === "null") return null;
  try {
    var parsed = new URL(trimmed, window.location.origin);
    if (parsed.pathname === "/sign-in" || parsed.pathname === "/undefined") return null;
    return parsed.href;
  } catch (e) {
    return null;
  }
}
function redirectFrom(res, data) {
  data = data && typeof data === "object" ? data : {};
  var nested = data.data && typeof data.data === "object" ? data.data : {};
  var candidates = [data.url, data.redirectTo, data.redirect_uri, nested.url, nested.redirectTo];
  if (typeof data.redirect === "string") candidates.push(data.redirect);
  for (var i = 0; i < candidates.length; i++) {
    var next = asRedirectUrl(candidates[i]);
    if (next) return next;
  }
  if (res.redirected) {
    var followed = asRedirectUrl(res.url);
    if (followed) return followed;
  }
  return asRedirectUrl(res.headers.get("Location") || res.headers.get("location"));
}
function go(url) {
  window.location.replace(url);
}
function jsonHeaders() {
  return { "content-type": "application/json", accept: "application/json" };
}
`;

export function signInHtml(oauthQuery: string): string {
  return layout(
    "Sign in — Stockroom",
    `
    <h1>Stockroom sign-in</h1>
    <p class="muted">Create an account or sign in. Your first sign-in creates a personal company so notes stay under that tenant.</p>
    <form id="form">
      <input type="hidden" id="oauth_query" name="oauth_query" value="${escapeHtml(oauthQuery)}" />
      <label for="email">Email</label>
      <input id="email" name="email" type="email" required autocomplete="username" />
      <label for="password">Password</label>
      <input id="password" name="password" type="password" required minlength="8" autocomplete="current-password" />
      <p id="error" class="error" hidden></p>
      <button id="sign-in-btn" type="button">Sign in</button>
      <button id="sign-up-btn" type="button">Create account</button>
    </form>
    <script>
      ${oauthScript}
      (function () {
        var form = document.getElementById("form");
        var errorEl = document.getElementById("error");
        var signInBtn = document.getElementById("sign-in-btn");
        var signUpBtn = document.getElementById("sign-up-btn");

        form.addEventListener("submit", function (event) {
          event.preventDefault();
          submit("sign-in");
        });

        function showError(message) {
          errorEl.hidden = false;
          errorEl.textContent = message;
        }

        async function continueOAuth(oauthQuery, extra) {
          if (!oauthQuery || oauthQuery.indexOf("sig=") === -1) {
            showError("Signed in, but this page is missing the OAuth request. Start again from Claude or ChatGPT.");
            return;
          }
          var body = Object.assign({ oauth_query: oauthQuery }, extra);
          var res = await fetch("/api/auth/oauth2/continue", {
            method: "POST",
            headers: jsonHeaders(),
            credentials: "include",
            body: JSON.stringify(body),
          });
          var text = await res.text();
          var data = parseBody(text);
          var redirectUrl = redirectFrom(res, data);
          if (redirectUrl) {
            go(redirectUrl);
            return;
          }
          if (!res.ok) {
            showError(parseError(res, text));
            return;
          }
          go("/api/auth/oauth2/authorize?" + oauthQuery);
        }

        async function submit(mode) {
          errorEl.hidden = true;
          var email = document.getElementById("email").value.trim();
          var password = document.getElementById("password").value;
          if (!email || !password) {
            showError("Enter an email and password.");
            return;
          }
          if (password.length < 8) {
            showError("Password must be at least 8 characters.");
            return;
          }

          signInBtn.disabled = true;
          signUpBtn.disabled = true;

          var path = mode === "sign-up" ? "/api/auth/sign-up/email" : "/api/auth/sign-in/email";
          var oauthQuery = oauthQueryFromPage();
          var body = {
            email: email,
            password: password,
            name: email.split("@")[0] || "Stockroom user",
          };
          if (oauthQuery) body.oauth_query = oauthQuery;

          try {
            var res = await fetch(path, {
              method: "POST",
              headers: jsonHeaders(),
              credentials: "include",
              body: JSON.stringify(body),
            });
            var text = await res.text();
            var data = parseBody(text);

            if (res.status >= 400 || (data && data.error && !asRedirectUrl(data.url))) {
              showError(parseError(res, text));
              return;
            }

            var redirectUrl = redirectFrom(res, data);
            if (redirectUrl) {
              go(redirectUrl);
              return;
            }
            await continueOAuth(
              oauthQuery,
              mode === "sign-up" ? { created: true } : { postLogin: true },
            );
          } catch (err) {
            showError(err && err.message ? err.message : String(err));
          } finally {
            signInBtn.disabled = false;
            signUpBtn.disabled = false;
          }
        }

        signInBtn.addEventListener("click", function () { submit("sign-in"); });
        signUpBtn.addEventListener("click", function () { submit("sign-up"); });
      })();
    </script>
    `,
  );
}

export function consentHtml(clientId: string, scope: string, oauthQuery: string): string {
  const host = (() => {
    try {
      return new URL(clientId).host;
    } catch {
      return clientId;
    }
  })();
  return layout(
    "Allow access — Stockroom",
    `
    <h1>Allow this app?</h1>
    <p>Client: <strong>${escapeHtml(host)}</strong></p>
    <p class="muted">Identifier: ${escapeHtml(clientId)}</p>
    <p>Requested scopes: <code>${escapeHtml(scope || "(none)")}</code></p>
    <p class="muted">This grants access to your Stockroom notes for the company on your session. Check the host against the app you started from (Claude or ChatGPT).</p>
    <input type="hidden" id="oauth_query" value="${escapeHtml(oauthQuery)}" />
    <button id="allow" type="button">Allow</button>
    <button id="deny" type="button">Deny</button>
    <p id="error" class="error" hidden></p>
    <script>
      ${oauthScript}
      async function consent(accept) {
        var errorEl = document.getElementById("error");
        errorEl.hidden = true;
        var oauthQuery = oauthQueryFromPage();
        if (!oauthQuery || oauthQuery.indexOf("sig=") === -1) {
          errorEl.textContent = "This consent page is missing the signed OAuth request. Start again from Claude or ChatGPT.";
          errorEl.hidden = false;
          return;
        }
        try {
          var res = await fetch("/api/auth/oauth2/consent", {
            method: "POST",
            headers: jsonHeaders(),
            credentials: "include",
            body: JSON.stringify({ accept: accept, oauth_query: oauthQuery }),
          });
          var text = await res.text();
          var data = parseBody(text);
          if (data && data.error && !asRedirectUrl(data.url)) {
            errorEl.textContent = parseError(res, text);
            errorEl.hidden = false;
            return;
          }
          var redirectUrl = redirectFrom(res, data);
          if (redirectUrl) {
            go(redirectUrl);
            return;
          }
          errorEl.textContent = parseError(res, text) || "Consent did not return a redirect URL.";
          errorEl.hidden = false;
        } catch (err) {
          errorEl.textContent = err && err.message ? err.message : String(err);
          errorEl.hidden = false;
        }
      }
      document.getElementById("allow").addEventListener("click", function () { consent(true); });
      document.getElementById("deny").addEventListener("click", function () { consent(false); });
    </script>
    `,
  );
}

export function invitationsHtml(
  email: string,
  invites: { id: string; organizationName: string; role: string; expiresAt: string }[],
  message = "",
): string {
  const list =
    invites.length === 0
      ? `<p class="muted">No open invitations for ${escapeHtml(email)}.</p>`
      : invites
          .map(
            (invite) => `
        <li>
          <strong>${escapeHtml(invite.organizationName)}</strong>
          as ${escapeHtml(invite.role)}
          (expires ${escapeHtml(invite.expiresAt.slice(0, 10))})
          <form method="post" action="/invitations/accept" style="display:inline">
            <input type="hidden" name="invitationId" value="${escapeHtml(invite.id)}" />
            <button type="submit">Accept</button>
          </form>
        </li>`,
          )
          .join("");
  return layout(
    "Invitations — Stockroom",
    `
    <h1>Company invitations</h1>
    <p class="muted">Signed in as ${escapeHtml(email)}. An invitation is accepted only when this verified email matches the address it was sent to. The server does not send email.</p>
    ${message ? `<p class="error">${escapeHtml(message)}</p>` : ""}
    <ul>${list}</ul>
    <p class="muted">After you accept, reconnect the MCP server in Claude or ChatGPT and pick that company at consent. There is no switch-company tool.</p>
    `,
  );
}