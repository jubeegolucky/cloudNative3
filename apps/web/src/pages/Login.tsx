import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth";
import { UI_LANGUAGES } from "../languages";

export default function Login() {
  const { t, i18n } = useTranslation();
  const { login } = useAuth();
  const [email, setEmail] = useState("be1@demo.local");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await login(email, password);
    } catch {
      setErr(t("loginFailed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={onSubmit}>
        <h1>{t("appTitle")}</h1>
        <div className="sub">{t("login")}</div>
        <div className="field">
          <label>{t("email")}</label>
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        {/* 密碼 */}
        <div className="field" style={{ position: "relative" }}>
          <label>{t("password")}</label>
          <input
            type={showPassword ? "text" : "password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            style={{
              width: "100%",
              paddingRight: "40px",
              boxSizing: "border-box",
            }}
          />

          {/* 眼睛按鈕 */}
          <button
            type="button"
            onClick={() => setShowPassword(!showPassword)}
            style={{
              position: "absolute",
              right: "12px",
              bottom: "10px",
              background: "none",
              border: "none",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 0,
              color: "#64748b",
            }}
          >
            {showPassword ? (
              // 張眼 SVG)
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
            ) : (
              // 閉眼 SVG)
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                <line x1="1" y1="1" x2="23" y2="23" />
              </svg>
            )}
          </button>
        </div>
        <button type="submit" className="btn-primary" disabled={busy}>
          {t("loginBtn")}
        </button>
        {err && <div className="err">{err}</div>}
        <div style={{ marginTop: 16, fontSize: 13, color: "#64748b" }}>
          <strong>展示帳號</strong>
          <div style={{ display: "grid", gap: 6, marginTop: 8 }}>
            {[
              ["管理員", "admin@demo.local"],
              ["主管", "mgr.be@demo.local"],
              ["員工", "be1@demo.local"],
            ].map(([label, account]) => (
              <button
                key={account}
                type="button"
                onClick={() => setEmail(account)}
                style={{
                  border: "1px solid #cbd5e1",
                  background: email === account ? "#f8fafc" : "white",
                  color: "#334155",
                  borderRadius: 6,
                  padding: "6px 8px",
                  textAlign: "left",
                  fontSize: 12,
                  fontWeight: 700,
                }}
              >
                {label} · {account}
              </button>
            ))}
          </div>
        </div>
        <div style={{ marginTop: 12, display: "flex", flexWrap: "wrap", gap: 8 }}>
          {UI_LANGUAGES.map(({ code, label }) => (
            <button
              type="button"
              key={code}
              onClick={() => i18n.changeLanguage(code)}
              style={{
                padding: "4px 10px",
                background: i18n.language === code ? "#0b2540" : "#e2e8f0",
                color: i18n.language === code ? "white" : "#475569",
                border: 0,
                borderRadius: 6,
                fontSize: 12,
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </form>
    </div>
  );
}
