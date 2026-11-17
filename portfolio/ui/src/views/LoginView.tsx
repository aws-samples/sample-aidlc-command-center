// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// The sign-in card, ported from login() in portfolio/web/repository-app.js.
// The resets login() ran before drawing it (connector, timeline options,
// workspace navigation, initiatives, navigation preview; the emptied #nav and
// the hidden Sign out button) are App's: it remounts the views and passes no
// session to the chrome while this is shown.
import { useState } from "react";
import { post } from "../api";

export function LoginView({ onSignedIn }: { onSignedIn: () => void }) {
  const [error, setError] = useState("");
  return (
    <section className="card login">
      <p className="eyebrow">AIDLC DASHBOARD</p>
      <h1>Open Portfolio</h1>
      <p className="subtitle">Use the access token issued by your dashboard administrator.</p>
      <form
        id="login-form"
        onSubmit={event => {
          event.preventDefault();
          const input = event.currentTarget.querySelector<HTMLInputElement>("#access-token");
          void (async () => {
            try {
              await post("/api/session", { token: input?.value ?? "" });
              onSignedIn();
            } catch (failure) {
              setError(failure instanceof Error ? failure.message : "Request failed.");
            }
          })();
        }}
      >
        <div className="field">
          <label htmlFor="access-token">Access token</label>
          <input id="access-token" type="password" required autoComplete="off" />
        </div>
        <button className="primary">Sign in</button>
        <p className="form-error" id="login-error">{error}</p>
      </form>
    </section>
  );
}
