import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type DepartmentRow,
  type EmployeeRow,
  type EmployeeCreatePayload,
  type EmployeeListResponse,
} from "../api";

type FormState = {
  email: string;
  name: string;
  phone: string;
  deptId: string;
  role: "EMPLOYEE" | "MANAGER" | "ADMIN";
  password: string;
};

const EMPTY_FORM: FormState = {
  email: "",
  name: "",
  phone: "",
  deptId: "",
  role: "EMPLOYEE",
  password: "",
};

type StatusFilter = "ALL" | "ACTIVE" | "INACTIVE";
type SortOption = "NAME_ASC" | "NAME_DESC" | "ROLE" | "WORK_AREA" | "DEPT" | "NEWEST" | "OLDEST";

function parseDeptMeta(deptName: string): { areaLabel: string; team: string } {
  const commandSuffix = " Command Center";
  if (deptName.endsWith(commandSuffix)) {
    return {
      areaLabel: deptName.slice(0, -commandSuffix.length),
      team: "Command Center",
    };
  }
  const splitAt = deptName.lastIndexOf(" ");
  if (splitAt <= 0) return { areaLabel: deptName, team: deptName };
  return {
    areaLabel: deptName.slice(0, splitAt),
    team: deptName.slice(splitAt + 1),
  };
}

const COUNTRY_LABELS: Record<string, string> = {
  tw: "台灣",
  ca: "加拿大",
  cn: "中國",
  de: "德國",
  jp: "日本",
  kr: "韓國",
  nl: "荷蘭",
  us: "美國",
};

function countryLabel(code: string | null | undefined): string {
  if (!code) return "—";
  return COUNTRY_LABELS[code.toLowerCase()] ?? code.toUpperCase();
}

const selectStyle: React.CSSProperties = {
  padding: "6px 10px",
  borderRadius: "6px",
  border: "1px solid #cbd5e1",
  fontSize: "13px",
  color: "#1e293b",
  background: "white",
  height: "34px",
  boxSizing: "border-box",
  minWidth: 0,
};

export default function EmployeeManagement() {
  const { t } = useTranslation();
  const [employees, setEmployees] = useState<EmployeeRow[]>([]);
  const [employeeTotal, setEmployeeTotal] = useState(0);
  const [filterOptions, setFilterOptions] = useState<EmployeeListResponse["filterOptions"]>({
    countries: [],
    workAreas: [],
    teams: [],
  });
  const [depts, setDepts] = useState<DepartmentRow[]>([]);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [editing, setEditing] = useState<EmployeeRow | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [selectedCountry, setSelectedCountry] = useState("TW");

  // 篩選與分頁控制狀態（預設每頁顯示 25 筆，避免名冊頁第一次打開過長）
  const [searchQuery, setSearchQuery] = useState("");
  const [countryFilter, setCountryFilter] = useState("ALL");
  const [workAreaFilter, setWorkAreaFilter] = useState("ALL");
  const [deptFilter, setDeptFilter] = useState("ALL");
  const [roleFilter, setRoleFilter] = useState<"ALL" | EmployeeRow["role"]>("ALL");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [sortBy, setSortBy] = useState<SortOption>("NAME_ASC");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [loading, setLoading] = useState(false);

  const deptNameById = useMemo(() => {
    const m: Record<string, string> = {};
    for (const d of depts) m[d.id] = d.name;
    return m;
  }, [depts]);

  const load = async () => {
    setLoading(true);
    try {
      const [employeePage, ds] = await Promise.all([
        api.adminEmployees({
          q: searchQuery,
          country: countryFilter,
          workAreaId: workAreaFilter,
          deptTeam: deptFilter,
          role: roleFilter,
          status: statusFilter,
          sort: sortBy,
          page: currentPage,
          pageSize,
        }),
        api.adminDepartments(),
      ]);
      setEmployees(employeePage.rows);
      setEmployeeTotal(employeePage.total);
      setFilterOptions(employeePage.filterOptions);
      setDepts(ds);
      if (!form.deptId && ds.length > 0) setForm((f) => ({ ...f, deptId: ds[0].id }));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- query state drives the admin employee list
  }, [
    searchQuery,
    countryFilter,
    workAreaFilter,
    deptFilter,
    roleFilter,
    statusFilter,
    sortBy,
    currentPage,
    pageSize,
  ]);

  // 當任意篩選條件變更時，自動將頁碼回歸第 1 頁
  useEffect(() => {
    setCurrentPage(1);
  }, [
    searchQuery,
    countryFilter,
    workAreaFilter,
    deptFilter,
    roleFilter,
    statusFilter,
    sortBy,
    pageSize,
  ]);

  const resetForm = () => {
    setForm({ ...EMPTY_FORM, deptId: depts[0]?.id ?? "" });
    setEditing(null);
    setError("");
    setIsFormModalOpen(false);
  };

  // 取出不重複的「國家地區」清單
  const countries = Array.from(
    new Set(
      depts.map((d) => {
        const parts = d.name.split(" ");
        return parts[0] || "";
      }),
    ),
  ).filter(Boolean);

  // 過濾出該國家的「職位選單」
  const filteredDepts = depts.filter((d) => d.name.startsWith(selectedCountry + " "));

  const employeeMetaById = useMemo(() => {
    const m = new Map<
      string,
      { deptName: string; team: string; areaLabel: string; countryCode: string | null }
    >();
    for (const emp of employees) {
      const deptName = emp.deptName ?? deptNameById[emp.deptId] ?? "";
      const { areaLabel, team } = parseDeptMeta(deptName);
      m.set(emp.id, {
        deptName,
        team,
        areaLabel,
        countryCode: emp.countryCode ?? null,
      });
    }
    return m;
  }, [employees, deptNameById]);

  const paginatedEmployees = employees;
  const totalPages = Math.max(1, Math.ceil(employeeTotal / pageSize));
  const rangeStart = employeeTotal === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const rangeEnd = Math.min((currentPage - 1) * pageSize + employees.length, employeeTotal);

  const hasActiveFilters =
    searchQuery.trim() !== "" ||
    countryFilter !== "ALL" ||
    workAreaFilter !== "ALL" ||
    deptFilter !== "ALL" ||
    roleFilter !== "ALL" ||
    statusFilter !== "ALL";

  const resetListFilters = () => {
    setSearchQuery("");
    setCountryFilter("ALL");
    setWorkAreaFilter("ALL");
    setDeptFilter("ALL");
    setRoleFilter("ALL");
    setStatusFilter("ALL");
    setSortBy("NAME_ASC");
  };

  const startEdit = (emp: EmployeeRow) => {
    setEditing(emp);
    setForm({
      email: emp.email,
      name: emp.name,
      phone: emp.phone ?? "",
      deptId: emp.deptId,
      role: emp.role,
      password: "",
    });
    setError("");
    setIsFormModalOpen(true);
  };

  const handleCreateNew = () => {
    resetForm();
    setIsFormModalOpen(true);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (editing) {
        await api.adminUpdateEmployee(editing.id, {
          name: form.name,
          phone: form.phone || null,
          deptId: form.deptId,
          role: form.role,
        });
      } else {
        const payload: EmployeeCreatePayload = {
          email: form.email,
          name: form.name,
          phone: form.phone || undefined,
          deptId: form.deptId,
          role: form.role,
          password: form.password || undefined,
        };
        const created = await api.adminCreateEmployee(payload);
        if (created.temporaryPassword) {
          alert(`員工已建立。系統產生的臨時密碼：${created.temporaryPassword}`);
        }
      }
      await load();
      resetForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async () => {
    if (!editing) return;
    try {
      setBusy(true);
      setError("");
      const result = await api.adminResetPassword(editing.id);
      alert(`員工 ${editing.name} 的臨時密碼已建立：${result.temporaryPassword}`);
    } catch (err: any) {
      setError(err.message || "重設密碼失敗");
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (emp: EmployeeRow) => {
    setBusy(true);
    try {
      if (emp.active) {
        await api.adminDisableEmployee(emp.id);
      } else {
        await api.adminUpdateEmployee(emp.id, { active: true });
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const getStatusButtonBg = (emp: EmployeeRow) => {
    if (busy) return "#cbd5e1";
    return emp.active ? "#dc2626" : "#16a34a";
  };

  // 抽出分頁按鈕的共用樣式物件
  const pageButtonStyle = (disabled: boolean): React.CSSProperties => ({
    padding: "4px 10px",
    border: "1px solid #cbd5e1",
    borderRadius: "4px",
    background: disabled ? "#f1f5f9" : "#ffffff",
    color: disabled ? "#94a3b8" : "#334155",
    cursor: disabled ? "not-allowed" : "pointer",
    fontSize: "13px",
    fontWeight: 600,
    height: "28px",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
  });

  return (
    <div className="card">
      {/* 頂部標題區 */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 24,
          width: "100%",
          boxSizing: "border-box",
        }}
      >
        <div style={{ width: "65%", textAlign: "left" }}>
          <h2
            style={{
              margin: 0,
              fontSize: "20px",
              fontWeight: 700,
              color: "#1e293b",
              whiteSpace: "nowrap",
            }}
          >
            {t("adminEmployeeManagement")}
          </h2>
          <p
            style={{
              marginTop: 4,
              color: "#64748b",
              fontSize: "13px",
              margin: 0,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {t("adminEmployeeManagementHint")}
          </p>
        </div>

        <div style={{ width: "35%", display: "flex", justifyContent: "flex-end" }}>
          <button
            type="button"
            onClick={handleCreateNew}
            className="btn-primary"
            style={{
              padding: "10px 20px",
              borderRadius: "6px",
              fontWeight: "bold",
              fontSize: "14px",
              whiteSpace: "nowrap",
              width: "auto",
              minWidth: "120px",
              cursor: "pointer",
              boxShadow: "0 2px 4px rgba(37, 99, 235, 0.1)",
            }}
          >
            + {t("adminCreateEmployee")}
          </button>
        </div>
      </div>

      <hr
        style={{
          border: "none",
          borderTop: "3px solid #f1f5f9",
          marginTop: 0,
          marginBottom: 20,
          width: "100%",
        }}
      />

      {/* 🛠️ 篩選面板：標準 4 欄格網系統（對齊不突兀） */}
      <div
        style={{
          marginBottom: 12,
          padding: "16px",
          background: "#f8fafc",
          borderRadius: 10,
          border: "1px solid #e2e8f0",
          display: "grid",
          gridTemplateColumns: "repeat(4, 1fr)", // 強制切成完美的等寬 4 欄
          gap: "12px",
        }}
      >
        {/* 第一行：搜尋（佔 2 欄大）、地區（1 欄）、廠區（1 欄） */}
        <label
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 4,
            fontSize: 12,
            textAlign: "left",
            gridColumn: "span 2",
          }}
        >
          <span style={{ color: "#64748b", fontWeight: 600 }}>{t("adminEmployeeSearch")}</span>
          <input
            type="search"
            placeholder={t("adminEmployeeSearchPlaceholder")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{
              ...selectStyle,
              width: "100%",
            }}
          />
        </label>

        <label
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 4,
            fontSize: 12,
            textAlign: "left",
          }}
        >
          <span style={{ color: "#64748b", fontWeight: 600 }}>
            {t("adminEmployeeFilterCountry")}
          </span>
          <select
            value={countryFilter}
            onChange={(e) => setCountryFilter(e.target.value)}
            style={{ ...selectStyle, width: "100%" }}
          >
            <option value="ALL">{t("adminEmployeeFilterAll")}</option>
            {filterOptions.countries.map((cc) => (
              <option key={cc} value={cc}>
                {countryLabel(cc)}
              </option>
            ))}
          </select>
        </label>

        <label
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 4,
            fontSize: 12,
            textAlign: "left",
          }}
        >
          <span style={{ color: "#64748b", fontWeight: 600 }}>
            {t("adminEmployeeFilterWorkArea")}
          </span>
          <select
            value={workAreaFilter}
            onChange={(e) => setWorkAreaFilter(e.target.value)}
            style={{ ...selectStyle, width: "100%" }}
          >
            <option value="ALL">{t("adminEmployeeFilterAll")}</option>
            {filterOptions.workAreas.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
            {employees.some((e) => !e.workAreaId) && (
              <option value="__none__">{t("adminEmployeeNoWorkArea")}</option>
            )}
          </select>
        </label>

        {/* 第二行：部門（1 欄）、職位（1 欄）、角色（1 欄）、狀態（1 欄） */}
        <label
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 4,
            fontSize: 12,
            textAlign: "left",
          }}
        >
          <span style={{ color: "#64748b", fontWeight: 600 }}>{t("adminEmployeeFilterDept")}</span>
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            style={{ ...selectStyle, width: "100%" }}
          >
            <option value="ALL">{t("adminEmployeeFilterAll")}</option>
            {filterOptions.teams.map((team) => (
              <option key={team} value={team}>
                {team}
              </option>
            ))}
          </select>
        </label>

        <label
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 4,
            fontSize: 12,
            textAlign: "left",
          }}
        >
          <span style={{ color: "#64748b", fontWeight: 600 }}>{t("adminEmployeeFilterRole")}</span>
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as typeof roleFilter)}
            style={{ ...selectStyle, width: "100%" }}
          >
            <option value="ALL">{t("adminEmployeeFilterAll")}</option>
            <option value="EMPLOYEE">{t("role.EMPLOYEE")}</option>
            <option value="MANAGER">{t("role.MANAGER")}</option>
            <option value="ADMIN">{t("role.ADMIN")}</option>
          </select>
        </label>

        <label
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 4,
            fontSize: 12,
            textAlign: "left",
          }}
        >
          <span style={{ color: "#64748b", fontWeight: 600 }}>
            {t("adminEmployeeFilterStatus")}
          </span>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            style={{ ...selectStyle, width: "100%" }}
          >
            <option value="ALL">{t("adminEmployeeFilterAll")}</option>
            <option value="ACTIVE">{t("adminEmployeeStatusActive")}</option>
            <option value="INACTIVE">{t("adminEmployeeStatusInactive")}</option>
          </select>
        </label>

        <label
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 4,
            fontSize: 12,
            textAlign: "left",
          }}
        >
          <span style={{ color: "#64748b", fontWeight: 600 }}>排序</span>
          <select
            value={sortBy} // 排序融合在此，或由下方獨立控制
            onChange={(e) => setSortBy(e.target.value as SortOption)}
            style={{ ...selectStyle, width: "100%" }}
          >
            <option value="NAME_ASC">{t("adminEmployeeSortNameAsc")}</option>
            <option value="NAME_DESC">{t("adminEmployeeSortNameDesc")}</option>
            <option value="ROLE">{t("adminEmployeeSortRole")}</option>
            <option value="WORK_AREA">{t("adminEmployeeSortWorkArea")}</option>
            <option value="DEPT">{t("adminEmployeeSortDept")}</option>
            <option value="NEWEST">{t("adminEmployeeSortNewest")}</option>
            <option value="OLDEST">{t("adminEmployeeSortOldest")}</option>
          </select>
        </label>
      </div>

      {/* 數據狀態列 */}
      {(employeeTotal > 0 || hasActiveFilters || loading) && (
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "8px 4px",
            marginBottom: 16,
            borderBottom: "1px solid #f1f5f9",
          }}
        >
          {/* 左側：數據統計文字與重設 */}
          <div style={{ fontSize: 13, color: "#475569", textAlign: "left" }}>
            <span>
              顯示第 <strong style={{ color: "#1e293b" }}>{rangeStart}</strong> 到{" "}
              <strong style={{ color: "#1e293b" }}>{rangeEnd}</strong> 筆 / 共{" "}
              <strong style={{ color: "#1e293b" }}>{employeeTotal}</strong> 筆資料
              {loading && <span style={{ marginLeft: 8, color: "#94a3b8" }}>{t("loading")}</span>}
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetListFilters}
                style={{
                  border: 0,
                  background: "transparent",
                  color: "#2563eb",
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                  padding: 0,
                  marginLeft: 14,
                }}
              >
                {t("adminEmployeeClearFilters")}
              </button>
            )}
          </div>

          {/* 右側：✨ 頂部分頁列（含首頁末頁、左右箭頭符號、筆數切換 10/25/50/100） */}
          {employeeTotal > 0 && (
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              {/* 顯示幾筆選單：10, 25, 50, 100 */}
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                style={{
                  ...selectStyle,
                  padding: "4px 8px",
                  fontSize: "12px",
                  height: "28px",
                }}
              >
                <option value={10}>10 筆/頁</option>
                <option value={25}>25 筆/頁</option>
                <option value={50}>50 筆/頁</option>
                <option value={100}>100 筆/頁</option>
              </select>

              {/* 頂部純符號控制組 */}
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage(1)}
                style={pageButtonStyle(currentPage === 1)}
                title="首頁"
              >
                «
              </button>
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
                style={pageButtonStyle(currentPage === 1)}
                title="上一頁"
              >
                ‹
              </button>
              <span
                style={{ fontSize: "13px", fontWeight: 600, color: "#475569", padding: "0 2px" }}
              >
                {currentPage} / {totalPages || 1}
              </span>
              <button
                type="button"
                disabled={currentPage === totalPages || totalPages === 0}
                onClick={() => setCurrentPage((p) => Math.min(p + 1, totalPages))}
                style={pageButtonStyle(currentPage === totalPages || totalPages === 0)}
                title="下一頁"
              >
                ›
              </button>
              <button
                type="button"
                disabled={currentPage === totalPages || totalPages === 0}
                onClick={() => setCurrentPage(totalPages)}
                style={pageButtonStyle(currentPage === totalPages || totalPages === 0)}
                title="末頁"
              >
                »
              </button>
            </div>
          )}
        </div>
      )}

      {/* 員工列表區 */}
      <div>
        {loading && (
          <p style={{ color: "#64748b", padding: "20px 0", textAlign: "left" }}>{t("loading")}</p>
        )}
        {!loading && employeeTotal === 0 && !hasActiveFilters && (
          <p style={{ color: "#64748b", padding: "20px 0", textAlign: "left" }}>
            {t("noEmployees")}
          </p>
        )}
        {!loading && employeeTotal === 0 && hasActiveFilters && (
          <p style={{ color: "#64748b", padding: "20px 0", textAlign: "left" }}>
            {t("adminEmployeeNoMatch")}
          </p>
        )}
        {!loading &&
          employees.length > 0 &&
          paginatedEmployees.map((emp) => {
            const meta = employeeMetaById.get(emp.id);
            const deptName = meta?.deptName ?? deptNameById[emp.deptId] ?? emp.deptId;
            return (
              <div
                key={emp.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "12px 0",
                  borderBottom: "1px solid #e2e8f0",
                  opacity: emp.active ? 1 : 0.5,
                }}
              >
                <div style={{ textAlign: "left", minWidth: 0, flex: 1, paddingRight: 12 }}>
                  <div
                    style={{
                      fontWeight: 600,
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    <span>{emp.name}</span>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        color: "#334155",
                        background: "#e2e8f0",
                        padding: "2px 8px",
                        borderRadius: 4,
                      }}
                    >
                      {t(`role.${emp.role}`)}
                    </span>
                    {emp.workAreaName && (
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 500,
                          color: "#1d4ed8",
                          background: "#eff6ff",
                          padding: "2px 8px",
                          borderRadius: 4,
                          border: "1px solid #bfdbfe",
                        }}
                      >
                        {emp.workAreaName}
                      </span>
                    )}
                    {meta?.team && (
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 500,
                          color: "#475569",
                          background: "#f1f5f9",
                          padding: "2px 8px",
                          borderRadius: 4,
                        }}
                      >
                        {meta.team}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 12, color: "#64748b", marginTop: 4 }}>
                    {emp.email}
                    {emp.phone && ` · ${emp.phone}`}
                  </div>
                  <div style={{ fontSize: 12, color: "#94a3b8", marginTop: 2 }}>
                    {deptName}
                    {emp.countryCode && ` · ${countryLabel(emp.countryCode)}`}
                    {!emp.active && ` · ${t("disabled")}`}
                  </div>
                </div>

                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <button
                    type="button"
                    onClick={() => startEdit(emp)}
                    disabled={busy}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "4px",
                      background: "#ffffff",
                      color: "#334155",
                      border: "1px solid #cbd5e1",
                      padding: "6px 14px",
                      borderRadius: "6px",
                      fontSize: "13px",
                      fontWeight: 600,
                      cursor: busy ? "not-allowed" : "pointer",
                      boxShadow: "0 1px 2px rgba(0, 0, 0, 0.05)",
                      transition: "all 0.2s ease",
                    }}
                    onMouseOver={(e) => {
                      if (!busy) e.currentTarget.style.backgroundColor = "#f8fafc";
                    }}
                    onMouseOut={(e) => {
                      if (!busy) e.currentTarget.style.backgroundColor = "#ffffff";
                    }}
                  >
                    {t("edit")}
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleActive(emp)}
                    disabled={busy}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "4px",
                      background: getStatusButtonBg(emp),
                      color: "#ffffff",
                      border: "none",
                      padding: "7px 14px",
                      borderRadius: "6px",
                      fontSize: "13px",
                      fontWeight: 600,
                      cursor: busy ? "not-allowed" : "pointer",
                      boxShadow: emp.active
                        ? "0 1px 2px rgba(220, 38, 38, 0.2)"
                        : "0 1px 2px rgba(22, 163, 74, 0.2)",
                      transition: "all 0.2s ease",
                    }}
                    onMouseOver={(e) => {
                      if (!busy)
                        e.currentTarget.style.backgroundColor = emp.active ? "#b91c1c" : "#15803d";
                    }}
                    onMouseOut={(e) => {
                      if (!busy)
                        e.currentTarget.style.backgroundColor = emp.active ? "#dc2626" : "#16a34a";
                    }}
                  >
                    {emp.active ? ` ${t("disable")}` : ` ${t("enable")}`}
                  </button>
                </div>
              </div>
            );
          })}
      </div>

      {/* 📊 ✨ 完整的「底部分頁控制列」（純左右純箭頭，無選擇筆數下拉選單） */}
      {employeeTotal > 0 && (
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "14px 16px",
            background: "#ffffff",
            borderTop: "1px solid #e2e8f0",
            marginTop: "16px",
            borderRadius: "8px",
            boxShadow: "0 1px 2px 0 rgba(0, 0, 0, 0.05)",
            fontSize: "13px",
            color: "#475569",
          }}
        >
          <div style={{ textAlign: "left" }}>
            顯示第 <span style={{ fontWeight: 600, color: "#1e293b" }}>{rangeStart}</span> 到{" "}
            <span style={{ fontWeight: 600, color: "#1e293b" }}>{rangeEnd}</span> 筆 / 總共{" "}
            <span style={{ fontWeight: 600, color: "#1e293b" }}>{employeeTotal}</span> 筆資料
          </div>

          {/* 底部按紐：僅保留左右箭頭與首尾頁 */}
          <div style={{ display: "flex", gap: "4px" }}>
            <button
              type="button"
              disabled={currentPage === 1}
              onClick={() => setCurrentPage(1)}
              style={pageButtonStyle(currentPage === 1)}
            >
              «
            </button>
            <button
              type="button"
              disabled={currentPage === 1}
              onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
              style={pageButtonStyle(currentPage === 1)}
            >
              ‹
            </button>
            <span
              style={{
                padding: "0 12px",
                height: "28px",
                display: "inline-flex",
                alignItems: "center",
                fontWeight: 600,
                color: "#1e293b",
              }}
            >
              第 {currentPage} / {totalPages || 1} 頁
            </span>
            <button
              type="button"
              disabled={currentPage === totalPages || totalPages === 0}
              onClick={() => setCurrentPage((p) => Math.min(p + 1, totalPages))}
              style={pageButtonStyle(currentPage === totalPages || totalPages === 0)}
            >
              ›
            </button>
            <button
              type="button"
              disabled={currentPage === totalPages || totalPages === 0}
              onClick={() => setCurrentPage(totalPages)}
              style={pageButtonStyle(currentPage === totalPages || totalPages === 0)}
            >
              »
            </button>
          </div>
        </div>
      )}

      {/* 員工新增/編輯的獨立彈出視窗 */}
      {isFormModalOpen && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100vw",
            height: "100vh",
            backgroundColor: "rgba(15, 23, 42, 0.4)",
            backdropFilter: "blur(6px)",
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            zIndex: 1000,
          }}
        >
          <div
            style={{
              backgroundColor: "#ffffff",
              padding: "36px",
              borderRadius: "16px",
              width: "min(440px, calc(100vw - 32px))",
              maxHeight: "calc(100vh - 32px)",
              overflowY: "auto",
              boxShadow: "0 25px 50px -12px rgba(0,0,0,0.25)",
              boxSizing: "border-box",
            }}
          >
            <h3
              style={{
                marginTop: 0,
                marginBottom: "24px",
                fontSize: "22px",
                fontWeight: 700,
                color: "#0f172a",
                textAlign: "left",
              }}
            >
              {editing ? `編輯員工：${editing.name}` : `新增員工帳號`}
            </h3>

            <form
              onSubmit={submit}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 16,
                width: "100%",
              }}
            >
              <input
                required
                type="email"
                placeholder={t("email")}
                value={form.email}
                disabled={!!editing}
                style={
                  editing
                    ? {
                        width: "100%",
                        padding: "10px 14px",
                        boxSizing: "border-box",
                        border: "1px solid #e2e8f0",
                        borderRadius: "6px",
                        fontSize: "14px",
                        backgroundColor: "#f1f5f9",
                        color: "#94a3b8",
                        cursor: "not-allowed",
                      }
                    : {
                        width: "100%",
                        padding: "10px 14px",
                        boxSizing: "border-box",
                        border: "1px solid #cbd5e1",
                        borderRadius: "6px",
                        fontSize: "14px",
                        color: "#334155",
                      }
                }
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
              <input
                required
                placeholder={t("name")}
                value={form.name}
                style={{
                  width: "100%",
                  padding: "10px 14px",
                  boxSizing: "border-box",
                  border: "1px solid #cbd5e1",
                  borderRadius: "6px",
                  fontSize: "14px",
                  color: "#334155",
                }}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
              <input
                placeholder={t("phone")}
                value={form.phone}
                style={{
                  width: "100%",
                  padding: "10px 14px",
                  boxSizing: "border-box",
                  border: "1px solid #cbd5e1",
                  borderRadius: "6px",
                  fontSize: "14px",
                  color: "#334155",
                }}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: "12px",
                  width: "100%",
                }}
              >
                <div style={{ width: "100%", textAlign: "left" }}>
                  <label
                    style={{
                      fontSize: "12px",
                      fontWeight: "bold",
                      color: "#64748b",
                      display: "block",
                      marginBottom: "4px",
                    }}
                  >
                    地區 / 國家
                  </label>
                  <select
                    value={selectedCountry}
                    style={{
                      width: "100%",
                      padding: "10px 24px 10px 14px",
                      boxSizing: "border-box",
                      border: "1px solid #cbd5e1",
                      borderRadius: "6px",
                      fontSize: "14px",
                      color: "#334155",
                      backgroundColor: "#ffffff",
                      cursor: "pointer",
                    }}
                    onChange={(e) => {
                      const newCountry = e.target.value;
                      setSelectedCountry(newCountry);

                      const firstDeptOfNewCountry = depts.find((d) =>
                        d.name.startsWith(newCountry + " "),
                      );
                      if (firstDeptOfNewCountry) {
                        setForm((prev) => ({ ...prev, deptId: firstDeptOfNewCountry.id }));
                      }
                    }}
                  >
                    {countries.map((country) => (
                      <option key={country} value={country}>
                        {country}
                      </option>
                    ))}
                  </select>
                </div>

                <div style={{ width: "100%", textAlign: "left" }}>
                  <label
                    style={{
                      fontSize: "12px",
                      fontWeight: "bold",
                      color: "#64748b",
                      display: "block",
                      marginBottom: "4px",
                    }}
                  >
                    排序
                  </label>
                  <select
                    value={form.deptId}
                    style={{
                      width: "100%",
                      padding: "10px 24px 10px 14px",
                      boxSizing: "border-box",
                      border: "1px solid #cbd5e1",
                      borderRadius: "6px",
                      fontSize: "14px",
                      color: "#334155",
                      backgroundColor: "#ffffff",
                      cursor: "pointer",
                    }}
                    onChange={(e) => setForm({ ...form, deptId: e.target.value })}
                  >
                    {filteredDepts.map((d) => {
                      const displayName = d.name.replace(selectedCountry + " ", "");
                      return (
                        <option key={d.id} value={d.id}>
                          {displayName}
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>
              <select
                value={form.role}
                style={{
                  width: "100%",
                  padding: "10px 14px",
                  boxSizing: "border-box",
                  border: "1px solid #cbd5e1",
                  borderRadius: "6px",
                  fontSize: "14px",
                  color: "#334155",
                }}
                onChange={(e) =>
                  setForm({ ...form, role: e.target.value as "EMPLOYEE" | "MANAGER" | "ADMIN" })
                }
                aria-label={t("role")}
              >
                <option value="EMPLOYEE">EMPLOYEE</option>
                <option value="MANAGER">MANAGER</option>
                <option value="ADMIN">ADMIN</option>
              </select>

              <div style={{ width: "100%" }}>
                {editing ? (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      border: "1px solid #cbd5e1",
                      borderRadius: "6px",
                      padding: "0 6px 0 14px",
                      height: "40px",
                      width: "100%",
                      boxSizing: "border-box",
                      backgroundColor: "#f8fafc",
                    }}
                  >
                    <span style={{ fontSize: "14px", fontWeight: 500, color: "#64748b" }}>
                      {t("password")}：已受加密保護
                    </span>
                    <button
                      type="button"
                      onClick={handleResetPassword}
                      disabled={busy}
                      style={{
                        backgroundColor: busy ? "#cbd5e1" : "#dc2626",
                        color: "#ffffff",
                        border: "none",
                        padding: "6px 12px",
                        borderRadius: "6px",
                        fontSize: "12px",
                        fontWeight: "bold",
                        cursor: busy ? "not-allowed" : "pointer",
                      }}
                    >
                      {busy ? "重設中..." : "產生臨時密碼"}
                    </button>
                  </div>
                ) : (
                  <div style={{ position: "relative", width: "100%" }}>
                    <input
                      type={showPassword ? "text" : "password"}
                      placeholder={`${t("password")}（可留空自動產生）`}
                      minLength={8}
                      style={{
                        width: "100%",
                        padding: "10px 40px 10px 14px",
                        boxSizing: "border-box",
                        border: "1px solid #cbd5e1",
                        borderRadius: "6px",
                        fontSize: "14px",
                        color: "#334155",
                      }}
                      value={form.password}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                    />
                    <div
                      style={{ marginTop: 6, color: "#64748b", fontSize: 12, textAlign: "left" }}
                    >
                      留空時系統會產生一次性臨時密碼，建立後只顯示一次。
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      style={{
                        position: "absolute",
                        right: "12px",
                        top: "20px",
                        transform: "translateY(-50%)",
                        background: "none",
                        border: "none",
                        cursor: "pointer",
                        fontSize: "16px",
                        padding: 0,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        userSelect: "none",
                        opacity: showPassword ? 1 : 0.4,
                        transition: "opacity 0.2s",
                      }}
                      title={showPassword ? "隱藏密碼" : "顯示密碼"}
                    >
                      {showPassword ? (
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          style={{ width: "18px", height: "18px", color: "#64748b" }}
                        >
                          <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                      ) : (
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          style={{ width: "18px", height: "18px", color: "#94a3b8" }}
                        >
                          <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                          <line x1="1" y1="1" x2="23" y2="23" />
                        </svg>
                      )}
                    </button>
                  </div>
                )}
              </div>

              <div style={{ display: "flex", gap: 12, marginTop: 12 }}>
                <button
                  type="submit"
                  disabled={busy}
                  className="btn-primary"
                  style={{
                    flex: 1,
                    padding: "12px",
                    borderRadius: "8px",
                    fontWeight: "bold",
                    fontSize: "14px",
                  }}
                >
                  {editing ? t("save") : t("adminCreateEmployee")}
                </button>
                <button
                  type="button"
                  onClick={resetForm}
                  disabled={busy}
                  style={{
                    flex: 1,
                    padding: "12px",
                    background: "#ffffff",
                    color: "#475569",
                    border: "1px solid #cbd5e1",
                    borderRadius: "8px",
                    fontWeight: "bold",
                    fontSize: "14px",
                    cursor: "pointer",
                    transition: "all 0.2s",
                  }}
                  onMouseOver={(e) => (e.currentTarget.style.backgroundColor = "#f8fafc")}
                  onMouseOut={(e) => (e.currentTarget.style.backgroundColor = "#ffffff")}
                >
                  {t("cancel")}
                </button>
              </div>

              {error && (
                <p className="err" style={{ margin: 0, marginTop: 4, textAlign: "left" }}>
                  {error}
                </p>
              )}
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
