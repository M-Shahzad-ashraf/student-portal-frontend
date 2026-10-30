import { useState, useEffect } from "react";
import { feesAPI } from "../api/fees";
import { classesAPI } from "../api/classes";
import { formatCurrency } from "../utils/helpers";
import { CAMPUSES, FEE_MONTHS } from "../utils/constants";
import toast from "react-hot-toast";

const CALENDAR_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const getCurrentMonth = () => CALENDAR_MONTHS[new Date().getMonth()];
const getCurrentYear = () => new Date().getFullYear();

const toDateInputValue = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const getPaidDateRange = (range) => {
  const today = new Date();
  const from = new Date(today);

  if (range === "week") {
    from.setDate(today.getDate() - 6);
  } else if (range === "month") {
    from.setDate(1);
  }

  const to =
    range === "month"
      ? new Date(today.getFullYear(), today.getMonth() + 1, 0)
      : today;

  return {
    from: toDateInputValue(from),
    to: toDateInputValue(to),
  };
};

const getAcademicStartYear = (month, year) =>
  month === "January" || month === "February" ? year - 1 : year;

const getFeeYearForMonth = (month, academicStartYear) =>
  month === "January" || month === "February"
    ? academicStartYear + 1
    : academicStartYear;

const getMonthsToSelected = (month) => {
  const selectedIndex = FEE_MONTHS.indexOf(month);
  return selectedIndex === -1
    ? [month]
    : FEE_MONTHS.slice(0, selectedIndex + 1);
};

const getCampusLabel = (campusId) =>
  CAMPUSES.find((campus) => campus.id === campusId)?.label || campusId || "-";

const FeeManagement = () => {
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState(null);
  const [defaulters, setDefaulters] = useState([]);
  const [activeTab, setActiveTab] = useState("overview");
  const [selectedMonth, setSelectedMonth] = useState(getCurrentMonth());
  const [selectedYear, setSelectedYear] = useState(getCurrentYear());
  const [campusFilter, setCampusFilter] = useState(CAMPUSES[0]?.id || "boys");
  const [classFilter, setClassFilter] = useState("");
  const [sectionFilter, setSectionFilter] = useState("all");
  const [classesList, setClassesList] = useState([]);
  const [classesLoading, setClassesLoading] = useState(false);
  const [minDueMonths, setMinDueMonths] = useState(1);

  const [paidRange, setPaidRange] = useState("today");
  // ✅ Custom date range states
  const [customFromDate, setCustomFromDate] = useState("");
  const [customToDate, setCustomToDate] = useState("");

  const [paidStudents, setPaidStudents] = useState([]);
  const [paidSummary, setPaidSummary] = useState({
    totalStudents: 0,
    totalPayments: 0,
    totalPaid: 0,
    campusTotals: [],
  });
  const [paidLoading, setPaidLoading] = useState(false);

  const yearOptions = [
    getCurrentYear() - 1,
    getCurrentYear(),
    getCurrentYear() + 1,
  ];
  const academicStartYear = getAcademicStartYear(selectedMonth, selectedYear);
  const selectedMonths = getMonthsToSelected(selectedMonth);
  const selectedClass = classesList.find((cls) => cls.id === classFilter);
  const availableSections = selectedClass?.sections || [];
  const visibleDefaulters = defaulters.filter(
    (def) => def.dueMonthCount >= minDueMonths,
  );

  useEffect(() => {
    fetchClasses(campusFilter);
  }, [campusFilter]);

  useEffect(() => {
    if (!classFilter) return;
    fetchData();
  }, [selectedMonth, selectedYear, campusFilter, classFilter, sectionFilter]);

  // ✅ Paid students fetch — custom range ke liye bhi trigger kare
  useEffect(() => {
    if (!classFilter) return;
    if (paidRange === "custom" && (!customFromDate || !customToDate)) return;
    fetchPaidStudents();
  }, [
    paidRange,
    customFromDate,
    customToDate,
    campusFilter,
    classFilter,
    sectionFilter,
  ]);

  const fetchClasses = async (targetCampus = campusFilter) => {
    setClassesLoading(true);
    try {
      const response = await classesAPI.getAll(
        targetCampus !== "all" ? targetCampus : undefined,
      );
      const list =
        targetCampus !== "all"
          ? response.data
          : Object.values(response.data || {}).flat();
      const validList = Array.isArray(list) ? list : [];
      setClassesList(validList);

      if (targetCampus !== "all" && validList.length > 0) {
        setClassFilter(validList[0].id);
      } else {
        setClassFilter("all");
      }
      setSectionFilter("all");
    } catch (error) {
      console.error("Failed to load classes:", error);
      setClassesList([]);
      setClassFilter("all");
      setSectionFilter("all");
    } finally {
      setClassesLoading(false);
    }
  };

  const fetchData = async () => {
    setLoading(true);
    try {
      const params = {
        ...(campusFilter !== "all" ? { campusId: campusFilter } : {}),
        ...(classFilter !== "all" ? { classId: classFilter } : {}),
        ...(sectionFilter !== "all" ? { section: sectionFilter } : {}),
      };
      const overviewRes = await feesAPI.getOverview({
        month: selectedMonth,
        year: selectedYear,
        ...params,
      });
      setOverview(overviewRes.data?.data || overviewRes.data);

      const monthlyReports = await Promise.all(
        selectedMonths.map(async (month) => {
          const year = getFeeYearForMonth(month, academicStartYear);
          const reportRes = await feesAPI.getMonthlyReport(month, year, params);
          return {
            month,
            year,
            rows: reportRes.data?.data || [],
          };
        }),
      );

      const defaulterMap = new Map();
      monthlyReports.forEach(({ month, rows }) => {
        rows.forEach((row) => {
          if (row.feeStatus !== "Unpaid" && row.feeStatus !== "Partial") return;

          const amount = row.amount || row.monthlyFee || 0;
          const paidAmount = row.paidAmount || 0;
          const outstanding = Math.max(0, amount - paidAmount);
          if (outstanding <= 0) return;

          const existing = defaulterMap.get(row.studentId) || {
            id: row.studentId,
            name: row.studentName,
            campusId: row.campusId,
            campus: getCampusLabel(row.campusId),
            className: row.className || row.classId,
            section: row.section,
            fatherPhone: row.fatherPhone,
            dueMonths: [],
            outstanding: 0,
          };

          existing.dueMonths.push(`${month} (${row.feeStatus})`);
          existing.outstanding += outstanding;
          defaulterMap.set(row.studentId, existing);
        });
      });

      setDefaulters(
        Array.from(defaulterMap.values())
          .map((def) => ({ ...def, dueMonthCount: def.dueMonths.length }))
          .sort(
            (a, b) =>
              b.dueMonthCount - a.dueMonthCount ||
              b.outstanding - a.outstanding,
          ),
      );
    } catch (error) {
      console.error("API Error:", error);
      toast.error(error.response?.data?.message || "Failed to load fee data");
    } finally {
      setLoading(false);
    }
  };

  async function fetchPaidStudents() {
    setPaidLoading(true);
    try {
      // ✅ Custom range ho to custom dates bhejo, warna predefined range
      const dateRange =
        paidRange === "custom"
          ? { from: customFromDate, to: customToDate }
          : getPaidDateRange(paidRange);

      const params = {
        ...dateRange,
        ...(campusFilter !== "all" ? { campusId: campusFilter } : {}),
        ...(classFilter !== "all" ? { classId: classFilter } : {}),
        ...(sectionFilter !== "all" ? { section: sectionFilter } : {}),
      };
      const response = await feesAPI.getPaidReport(params);
      setPaidStudents(response.data?.data || []);
      setPaidSummary(
        response.data?.summary || {
          totalStudents: 0,
          totalPayments: 0,
          totalPaid: 0,
          campusTotals: [],
        },
      );
    } catch (error) {
      console.error("Paid fee report API Error:", error);
      setPaidStudents([]);
      setPaidSummary({
        totalStudents: 0,
        totalPayments: 0,
        totalPaid: 0,
        campusTotals: [],
      });
      toast.error(
        error.response?.data?.message || "Failed to load paid students",
      );
    } finally {
      setPaidLoading(false);
    }
  }

  // ✅ Dynamic label
  const paidRangeLabel =
    paidRange === "today"
      ? "Today"
      : paidRange === "week"
        ? "Last 7 Days"
        : paidRange === "month"
          ? "This Month"
          : customFromDate && customToDate
            ? `${new Date(customFromDate).toLocaleDateString("en-PK")} - ${new Date(customToDate).toLocaleDateString("en-PK")}`
            : "Custom Range";

  const handlePrintDefaulters = () => {
    const title = `Outstanding Defaulters - ${selectedMonth} ${selectedYear}`;
    const campusText =
      campusFilter === "all" ? "All Campuses" : getCampusLabel(campusFilter);
    const classText =
      classFilter === "all"
        ? "All Classes"
        : selectedClass?.name || classFilter;
    const sectionText =
      sectionFilter === "all" ? "All Sections" : `Section ${sectionFilter}`;
    const rows = visibleDefaulters
      .map(
        (def, index) => `
      <tr>
        <td>${index + 1}</td>
        <td>${def.id}</td>
        <td>${def.name || ""}</td>
        <td>${def.campus}</td>
        <td>${def.className || ""} ${def.section ? `(${def.section})` : ""}</td>
        <td>${def.fatherPhone || ""}</td>
        <td>${def.dueMonths.join(", ")}</td>
        <td>${def.outstanding.toLocaleString("en-PK")}</td>
      </tr>
    `,
      )
      .join("");

    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      toast.error("Please allow popups to print");
      return;
    }

    printWindow.document.write(`
      <html>
        <head>
          <title>${title}</title>
          <style>
            body { font-family: Arial, sans-serif; padding: 24px; color: #111827; }
            h1 { font-size: 20px; margin: 0 0 6px; }
            .meta { font-size: 12px; color: #4b5563; margin-bottom: 16px; }
            table { width: 100%; border-collapse: collapse; font-size: 11px; }
            th, td { border: 1px solid #d1d5db; padding: 6px; text-align: left; vertical-align: top; }
            th { background: #e6f1fb; }
            td:last-child, th:last-child { text-align: right; }
          </style>
        </head>
        <body>
          <h1>${title}</h1>
          <div class="meta">${campusText} | ${classText} | ${sectionText} | ${minDueMonths}+ due month(s) | Total students: ${visibleDefaulters.length}</div>
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>ID</th>
                <th>Name</th>
                <th>Campus</th>
                <th>Class</th>
                <th>Father Contact</th>
                <th>Due Months</th>
                <th>Outstanding</th>
              </tr>
            </thead>
            <tbody>${rows || '<tr><td colspan="8">No defaulters found</td></tr>'}</tbody>
          </table>
        </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
  };

  const handlePrintPaidStudents = () => {
    const title = `Paid Students Report - ${paidRangeLabel}`;
    const campusText =
      campusFilter === "all" ? "All Campuses" : getCampusLabel(campusFilter);
    const classText =
      classFilter === "all"
        ? "All Classes"
        : selectedClass?.name || classFilter;
    const sectionText =
      sectionFilter === "all" ? "All Sections" : `Section ${sectionFilter}`;
    const campusTotalsRows = (paidSummary.campusTotals || [])
      .map(
        (ct) => `
      <tr>
        <td style="font-weight: bold; color: #1e40af;">${!ct.campusId || ct.campusId === "null" ? "Campus Not Recorded" : getCampusLabel(ct.campusId)}</td>
        <td style="text-align: center;">${ct.totalPayments}</td>
        <td style="text-align: right; font-weight: bold; color: #065f46;">PKR ${ct.totalPaid.toLocaleString("en-PK")}</td>
      </tr>
    `,
      )
      .join("");

    const rows = paidStudents
      .map(
        (student, index) => `
      <tr>
        <td style="text-align: center;">${index + 1}</td>
        <td>${student.studentId}</td>
        <td><strong>${student.studentName || ""}</strong></td>
        <td>${getCampusLabel(student.campusId)}</td>
        <td>${student.className || student.classId || "-"} ${student.section ? `(${student.section})` : ""}</td>
        <td>${student.paidMonths.join(", ")}</td>
        <td>
          <div style="font-size: 10px;">
            ${student.payments
              .map(
                (p) =>
                  `• ${p.month}: <span style="color: #1e40af;">${getCampusLabel(p.receivedAtCampusId)}</span>`,
              )
              .join("<br/>")}
          </div>
        </td>
        <td>${new Date(student.latestPaidDate).toLocaleDateString("en-PK")}</td>
        <td style="text-align: center;">${student.paymentCount}</td>
        <td style="text-align: right; font-weight: bold; color: #065f46;">${student.totalPaid.toLocaleString("en-PK")}</td>
      </tr>
    `,
      )
      .join("");

    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      toast.error("Please allow popups to print");
      return;
    }

    printWindow.document.write(`
      <html>
        <head>
          <title>${title}</title>
          <style>
            @media print {
              @page { margin: 1cm; }
              body { -webkit-print-color-adjust: exact; }
            }
            body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; padding: 20px; color: #1f2937; line-height: 1.4; }
            .header { border-bottom: 2px solid #185fa5; padding-bottom: 10px; margin-bottom: 20px; }
            h1 { font-size: 24px; color: #185fa5; margin: 0; }
            .meta { font-size: 13px; color: #4b5563; margin-top: 5px; }
            
            .summary-container { display: flex; gap: 20px; margin-bottom: 25px; align-items: flex-start; }
            
            .overall-stats { flex: 1; display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
            .stat-card { background: #f8fafc; border: 1px solid #e2e8f0; padding: 12px; border-radius: 8px; }
            .stat-label { font-size: 11px; color: #64748b; text-transform: uppercase; font-weight: 600; }
            .stat-value { font-size: 18px; font-weight: 700; color: #0f172a; margin-top: 4px; }
            
            .campus-summary-box { flex: 1; background: #f0fdf4; border: 1px solid #dcfce7; padding: 15px; border-radius: 8px; }
            .campus-summary-box h2 { font-size: 14px; margin: 0 0 10px; color: #166534; text-transform: uppercase; letter-spacing: 0.05em; }
            .campus-table { width: 100%; border-collapse: collapse; font-size: 12px; }
            .campus-table th { text-align: left; color: #3f6212; border-bottom: 1px solid #dcfce7; padding: 4px 0; }
            .campus-table td { padding: 6px 0; border-bottom: 1px dotted #dcfce7; }

            table.main-table { width: 100%; border-collapse: collapse; font-size: 11px; margin-top: 10px; }
            table.main-table th { background: #f1f5f9; color: #475569; font-weight: 600; text-align: left; padding: 10px 8px; border: 1px solid #e2e8f0; }
            table.main-table td { padding: 8px; border: 1px solid #e2e8f0; vertical-align: top; }
            table.main-table tr:nth-child(even) { background: #f8fafc; }
            
            .footer { margin-top: 30px; font-size: 10px; color: #94a3b8; text-align: center; border-top: 1px solid #e2e8f0; padding-top: 10px; }
          </style>
        </head>
        <body>
          <div class="header">
            <h1>${title}</h1>
            <div class="meta">Generated on: ${new Date().toLocaleString()} | Filters: ${campusText}, ${classText}, ${sectionText}</div>
          </div>
          
          <div class="summary-container">
            <div class="overall-stats">
              <div class="stat-card">
                <div class="stat-label">Total Students</div>
                <div class="stat-value">${paidSummary.totalStudents}</div>
              </div>
              <div class="stat-card">
                <div class="stat-label">Total Payments</div>
                <div class="stat-value">${paidSummary.totalPayments}</div>
              </div>
              <div class="stat-card">
                <div class="stat-label">Total Collection</div>
                <div class="stat-value">PKR ${paidSummary.totalPaid.toLocaleString("en-PK")}</div>
              </div>
            </div>
            
            <div class="campus-summary-box">
              <h2>Collection by Receiving Campus</h2>
              <table class="campus-table">
                <thead>
                  <tr>
                    <th>Campus</th>
                    <th style="text-align: center;">Payments</th>
                    <th style="text-align: right;">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  ${campusTotalsRows || '<tr><td colspan="3">No records found</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>

          <table class="main-table">
            <thead>
              <tr>
                <th style="width: 30px;">#</th>
                <th style="width: 60px;">Std ID</th>
                <th>Student Name</th>
                <th>Home Campus</th>
                <th>Class</th>
                <th>Paid Months</th>
                <th>Received At</th>
                <th>Last Paid Date</th>
                <th style="text-align: center;">Qty</th>
                <th style="text-align: right;">Total Paid</th>
              </tr>
            </thead>
            <tbody>
              ${rows || '<tr><td colspan="10" style="text-align: center; padding: 20px;">No records match the current filters</td></tr>'}
            </tbody>
          </table>
          
          <div class="footer">
            School Management System - Fee Collection Report
          </div>
        </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
  };

  const ovData = overview?.data || overview;

  return (
    <div>
      {/* ── Top Header ─────────────────────────────── */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-3">
          <div className="text-lg md:text-xl font-bold text-gray-900">
            Fee Overview - {selectedMonth} {selectedYear}
          </div>
          {loading && (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 text-[#185fa5] border border-blue-200 shadow-sm animate-pulse">
              <div className="w-3.5 h-3.5 border-2 border-[#185fa5] border-t-transparent rounded-full animate-spin"></div>
              <span>Updating...</span>
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={campusFilter}
            onChange={(e) => {
              const newCampus = e.target.value;
              setClassFilter("");
              setCampusFilter(newCampus);
            }}
            className="py-1.5 px-3 border border-[#c5d8ef] rounded-lg text-sm bg-[#fafcff] focus:border-[#185fa5] outline-none cursor-pointer"
          >
            <option value="all">All Campuses</option>
            {CAMPUSES.map((campus) => (
              <option key={campus.id} value={campus.id}>
                {campus.label}
              </option>
            ))}
          </select>
          <select
            value={classFilter}
            onChange={(e) => {
              setClassFilter(e.target.value);
              setSectionFilter("all");
            }}
            disabled={classesLoading}
            className="py-1.5 px-3 border border-[#c5d8ef] rounded-lg text-sm bg-[#fafcff] focus:border-[#185fa5] outline-none cursor-pointer disabled:bg-gray-100 disabled:cursor-not-allowed"
          >
            <option value="all">All Classes</option>
            {classesList.map((cls) => (
              <option key={`${cls.campusId}-${cls.id}`} value={cls.id}>
                {campusFilter === "all"
                  ? `${getCampusLabel(cls.campusId)} - `
                  : ""}
                {cls.name}
              </option>
            ))}
          </select>
          <select
            value={sectionFilter}
            onChange={(e) => setSectionFilter(e.target.value)}
            disabled={classFilter === "all"}
            className="py-1.5 px-3 border border-[#c5d8ef] rounded-lg text-sm bg-[#fafcff] focus:border-[#185fa5] outline-none cursor-pointer disabled:bg-gray-100 disabled:cursor-not-allowed"
          >
            <option value="all">All Sections</option>
            {availableSections.map((section) => (
              <option key={section} value={section}>
                Section {section}
              </option>
            ))}
          </select>
          <select
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="py-1.5 px-3 border border-[#c5d8ef] rounded-lg text-sm bg-[#fafcff] focus:border-[#185fa5] outline-none cursor-pointer"
          >
            {CALENDAR_MONTHS.map((month) => (
              <option key={month} value={month}>
                {month}
              </option>
            ))}
          </select>
          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(parseInt(e.target.value, 10))}
            className="py-1.5 px-3 border border-[#c5d8ef] rounded-lg text-sm bg-[#fafcff] focus:border-[#185fa5] outline-none cursor-pointer"
          >
            {yearOptions.map((year) => (
              <option key={year} value={year}>
                {year}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* ── Stats Cards ─────────────────────────────── */}
      <div
        className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-5 transition-opacity duration-200 ${loading ? "opacity-60" : "opacity-100"}`}
      >
        <div className="bg-white rounded-lg border border-[#c5d8ef] p-3.5 flex items-center gap-3 shadow-sm">
          <div className="w-10 h-10 rounded-[9px] flex items-center justify-center text-lg shrink-0 bg-[#e1f5ee] text-[#0f6e56]">
            <i className="ti ti-check-circle"></i>
          </div>
          <div>
            <div className="text-lg md:text-xl font-bold text-gray-900">
              {ovData?.paid || 0}
            </div>
            <div className="text-[11px] text-[#4a5568]">Paid</div>
          </div>
        </div>
        <div className="bg-white rounded-lg border border-[#c5d8ef] p-3.5 flex items-center gap-3 shadow-sm">
          <div className="w-10 h-10 rounded-[9px] flex items-center justify-center text-lg shrink-0 bg-[#fcebeb] text-[#a32d2d]">
            <i className="ti ti-x"></i>
          </div>
          <div>
            <div className="text-lg md:text-xl font-bold text-gray-900">
              {ovData?.unpaid || 0}
            </div>
            <div className="text-[11px] text-[#4a5568]">Unpaid</div>
          </div>
        </div>
        <div className="bg-white rounded-lg border border-[#c5d8ef] p-3.5 flex items-center gap-3 shadow-sm">
          <div className="w-10 h-10 rounded-[9px] flex items-center justify-center text-lg shrink-0 bg-[#faeeda] text-[#ba7517]">
            <i className="ti ti-coins"></i>
          </div>
          <div>
            <div className="text-lg md:text-xl font-bold text-gray-900">
              {ovData?.partial || 0}
            </div>
            <div className="text-[11px] text-[#4a5568]">Partial</div>
          </div>
        </div>
        <div className="bg-white rounded-lg border border-[#c5d8ef] p-3.5 flex items-center gap-3 shadow-sm">
          <div className="w-10 h-10 rounded-[9px] flex items-center justify-center text-lg shrink-0 bg-[#e6f1fb] text-[#185fa5]">
            <i className="ti ti-coin"></i>
          </div>
          <div>
            <div className="text-lg md:text-xl font-bold text-gray-900">
              {formatCurrency(ovData?.totalCollected || ovData?.collected || 0)}
            </div>
            <div className="text-[11px] text-[#4a5568]">Collected</div>
          </div>
        </div>
      </div>

      {/* ── Tabs ────────────────────────────────────── */}
      <div className="flex gap-2 mb-4 flex-wrap">
        <button
          onClick={() => setActiveTab("overview")}
          className={`py-1.5 px-4 rounded-lg text-xs md:text-sm font-semibold cursor-pointer ${activeTab === "overview" ? "bg-[#185fa5] text-white" : "bg-white text-[#185fa5] border border-[#185fa5]"}`}
        >
          Monthly Campus Grid
        </button>
        <button
          onClick={() => setActiveTab("defaulters")}
          className={`py-1.5 px-4 rounded-lg text-xs md:text-sm font-semibold cursor-pointer ${activeTab === "defaulters" ? "bg-[#185fa5] text-white" : "bg-white text-[#185fa5] border border-[#185fa5]"}`}
        >
          Outstanding Defaulters Register
          {!loading && visibleDefaulters.length > 0 && (
            <span className="ml-1.5 px-2 py-0.5 text-xs rounded-full bg-red-100 text-red-700">
              {visibleDefaulters.length}
            </span>
          )}
        </button>
        <button
          onClick={() => setActiveTab("paid")}
          className={`py-1.5 px-4 rounded-lg text-xs md:text-sm font-semibold cursor-pointer ${activeTab === "paid" ? "bg-[#185fa5] text-white" : "bg-white text-[#185fa5] border border-[#185fa5]"}`}
        >
          Paid Students
        </button>
      </div>

      {/* ── Overview Tab ────────────────────────────── */}
      {activeTab === "overview" && (
        <div className="bg-white rounded-[10px] border border-[#c5d8ef] p-4 shadow-sm">
          {loading ? (
            <div className="py-8 flex flex-col items-center justify-center text-gray-500 gap-2">
              <div className="w-6 h-6 border-2 border-[#185fa5] border-t-transparent rounded-full animate-spin"></div>
              <span className="text-xs text-gray-500">Loading overview...</span>
            </div>
          ) : (
            <>
              <div className="text-sm font-semibold text-gray-800">
                {campusFilter === "all"
                  ? "All Campuses"
                  : getCampusLabel(campusFilter)}{" "}
                {classFilter !== "all" && selectedClass
                  ? `- ${selectedClass.name} `
                  : ""}
                summary for {selectedMonth} {selectedYear}
              </div>
              <div className="text-xs text-[#4a5568] mt-1">
                Expected: {formatCurrency(ovData?.expectedTotal || 0)} |
                Collection Rate: {ovData?.collectionRate || 0}%
              </div>
            </>
          )}
        </div>
      )}

      {/* ── Defaulters Tab ──────────────────────────── */}
      {activeTab === "defaulters" && (
        <div className="bg-white rounded-[10px] border border-[#c5d8ef] overflow-hidden shadow-sm">
          <div className="p-4 bg-[#fcf9f2] border-b border-[#c5d8ef] flex items-center justify-between gap-3 flex-wrap">
            <div>
              <span className="font-bold text-gray-800">
                <i className="ti ti-alert-triangle text-[#ba7517] mr-1"></i>{" "}
                Outstanding Defaulter Register - March to {selectedMonth}{" "}
                {selectedYear}
              </span>
              <div className="text-xs text-[#4a5568] mt-1">
                {campusFilter === "all"
                  ? "All Campuses"
                  : getCampusLabel(campusFilter)}
                {" | "}
                {classFilter === "all"
                  ? "All Classes"
                  : selectedClass?.name || classFilter}
                {" | "}
                {sectionFilter === "all"
                  ? "All Sections"
                  : `Section ${sectionFilter}`}
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={minDueMonths}
                onChange={(e) => setMinDueMonths(parseInt(e.target.value, 10))}
                className="py-1.5 px-3 border border-[#c5d8ef] rounded-lg text-sm bg-white focus:border-[#185fa5] outline-none cursor-pointer"
              >
                <option value={1}>1+ due month</option>
                <option value={2}>2+ due months</option>
                <option value={3}>3+ due months</option>
              </select>
              <button
                type="button"
                onClick={handlePrintDefaulters}
                disabled={loading || visibleDefaulters.length === 0}
                className="py-1.5 px-3 rounded-lg text-xs md:text-sm font-semibold bg-[#185fa5] text-white hover:bg-[#378add] inline-flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <i className="ti ti-printer"></i> Print
              </button>
            </div>
          </div>
          <div className="w-full overflow-x-auto">
            <table className="w-full border-collapse text-xs md:text-sm min-w-[1000px]">
              <thead className="bg-[#f0f5fb] text-[#4a5568] text-[11px] font-bold uppercase tracking-wider text-left border-b border-[#c5d8ef]">
                <tr>
                  <th className="py-3 px-3.5">ID / Name</th>
                  <th className="py-3 px-3.5">Campus / Class</th>
                  <th className="py-3 px-3.5">Father Contact</th>
                  <th className="py-3 px-3.5">Due Months</th>
                  <th className="py-3 px-3.5 text-right">Outstanding</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan="5" className="text-center py-16 text-gray-500">
                      <div className="flex flex-col items-center justify-center gap-2.5">
                        <div className="w-7 h-7 border-2 border-[#ba7517] border-t-transparent rounded-full animate-spin"></div>
                        <span className="text-xs font-medium text-gray-600">
                          Loading defaulters list...
                        </span>
                      </div>
                    </td>
                  </tr>
                ) : visibleDefaulters.length === 0 ? (
                  <tr>
                    <td colSpan="5" className="text-center py-8 text-gray-500">
                      No defaulters found for this filter
                    </td>
                  </tr>
                ) : (
                  visibleDefaulters.map((def) => (
                    <tr key={def.id} className="hover:bg-red-50/40">
                      <td className="py-3 px-3.5 border-b border-[#eef3f9] align-middle">
                        <div className="font-bold text-gray-900">
                          {def.name}
                        </div>
                        <div className="text-[10px] text-[#4a5568]">
                          {def.id}
                        </div>
                      </td>
                      <td className="py-3 px-3.5 border-b border-[#eef3f9] align-middle">
                        <div>{def.campus}</div>
                        <div className="text-xs text-gray-500">
                          {def.className} ({def.section})
                        </div>
                      </td>
                      <td className="py-3 px-3.5 border-b border-[#eef3f9] align-middle">
                        {def.fatherPhone || "-"}
                      </td>
                      <td className="py-3 px-3.5 border-b border-[#eef3f9] align-middle text-[#ba7517] font-semibold">
                        <div>{def.dueMonthCount} month(s)</div>
                        <div className="text-[11px] text-[#4a5568] font-normal">
                          {def.dueMonths.join(", ")}
                        </div>
                      </td>
                      <td className="py-3 px-3.5 border-b border-[#eef3f9] align-middle text-right font-bold text-red-600">
                        {formatCurrency(def.outstanding)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Paid Students Tab ───────────────────────── */}
      {activeTab === "paid" && (
        <div className="bg-white rounded-[10px] border border-[#c5d8ef] overflow-hidden shadow-sm">
          <div className="p-4 bg-[#f0f8f5] border-b border-[#c5d8ef] flex items-center justify-between gap-3 flex-wrap">
            <div>
              <div className="font-bold text-gray-800">
                <i className="ti ti-circle-check text-[#0f6e56] mr-1"></i>
                Paid Students - {paidRangeLabel}
              </div>
              <div className="text-xs text-[#4a5568] mt-1">
                {paidSummary.totalStudents} students |{" "}
                {paidSummary.totalPayments} payment(s) | Total collected:{" "}
                {formatCurrency(paidSummary.totalPaid)}
              </div>
              {paidSummary.campusTotals?.length > 0 && (
                <div className="flex flex-wrap gap-x-4 gap-y-1 mt-1 text-xs">
                  <span className="text-gray-500 font-medium">
                    Collection by Receiving Campus:
                  </span>
                  {paidSummary.campusTotals.map((ct) => (
                    <span
                      key={ct.campusId || "null"}
                      className="text-[#0f6e56] font-semibold flex items-center gap-1"
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-[#0f6e56]"></span>
                      {!ct.campusId || ct.campusId === "null"
                        ? "Not Recorded"
                        : getCampusLabel(ct.campusId)}
                      : {formatCurrency(ct.totalPaid)}
                      <span className="text-[10px] text-gray-400 font-normal ml-0.5">
                        ({ct.totalPayments})
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {/* Range buttons + Custom */}
              <div className="flex items-center gap-1 p-1 bg-white border border-[#c5d8ef] rounded-lg">
                {["today", "week", "month", "custom"].map((range) => (
                  <button
                    key={range}
                    type="button"
                    onClick={() => setPaidRange(range)}
                    className={`py-1.5 px-3 rounded-md text-xs font-semibold cursor-pointer ${
                      paidRange === range
                        ? "bg-[#0f6e56] text-white"
                        : "text-[#0f6e56] hover:bg-[#e1f5ee]"
                    }`}
                  >
                    {range === "today"
                      ? "Today"
                      : range === "week"
                        ? "7 Days"
                        : range === "month"
                          ? "Month"
                          : "Custom"}
                  </button>
                ))}
              </div>

              {/* ✅ Custom date inputs */}
              {paidRange === "custom" && (
                <div className="flex items-center gap-2 flex-wrap">
                  <input
                    type="date"
                    value={customFromDate}
                    max={customToDate || toDateInputValue(new Date())}
                    onChange={(e) => setCustomFromDate(e.target.value)}
                    className="py-1.5 px-2.5 border border-[#c5d8ef] rounded-lg text-xs bg-white focus:border-[#0f6e56] outline-none"
                  />
                  <span className="text-xs text-[#4a5568]">to</span>
                  <input
                    type="date"
                    value={customToDate}
                    min={customFromDate}
                    max={toDateInputValue(new Date())}
                    onChange={(e) => setCustomToDate(e.target.value)}
                    className="py-1.5 px-2.5 border border-[#c5d8ef] rounded-lg text-xs bg-white focus:border-[#0f6e56] outline-none"
                  />
                </div>
              )}

              <button
                type="button"
                onClick={handlePrintPaidStudents}
                disabled={paidLoading || paidStudents.length === 0}
                className="py-1.5 px-3 rounded-lg text-xs md:text-sm font-semibold bg-[#0f6e56] text-white hover:bg-[#1a8a6e] inline-flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <i className="ti ti-printer"></i> Print
              </button>
            </div>
          </div>

          <div className="w-full overflow-x-auto">
            <table className="w-full border-collapse text-xs md:text-sm min-w-[850px]">
              <thead className="bg-[#f0f5fb] text-[#4a5568] text-[11px] font-bold uppercase tracking-wider text-left border-b border-[#c5d8ef]">
                <tr>
                  <th className="py-3 px-3.5">ID / Name</th>
                  <th className="py-3 px-3.5">Student Campus / Class</th>
                  <th className="py-3 px-3.5">Paid Months</th>
                  <th className="py-3 px-3.5">Received At</th>
                  <th className="py-3 px-3.5">Latest Paid Date</th>
                  <th className="py-3 px-3.5 text-center">Payments</th>
                  <th className="py-3 px-3.5 text-right">Total Paid</th>
                </tr>
              </thead>
              <tbody>
                {paidLoading ? (
                  <tr>
                    <td colSpan="7" className="text-center py-16 text-gray-500">
                      <div className="flex flex-col items-center justify-center gap-2.5">
                        <div className="w-7 h-7 border-2 border-[#0f6e56] border-t-transparent rounded-full animate-spin"></div>
                        <span className="text-xs font-medium text-gray-600">
                          Loading paid students...
                        </span>
                      </div>
                    </td>
                  </tr>
                ) : paidStudents.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="text-center py-8 text-gray-500">
                      No paid students found for this date range
                    </td>
                  </tr>
                ) : (
                  paidStudents.map((student) => (
                    <tr key={student.studentId} className="hover:bg-[#f0f8f5]">
                      <td className="py-3 px-3.5 border-b border-[#eef3f9] align-middle">
                        <div className="font-bold text-gray-900">
                          {student.studentName}
                        </div>
                        <div className="text-[10px] text-[#4a5568]">
                          {student.studentId}
                        </div>
                      </td>
                      <td className="py-3 px-3.5 border-b border-[#eef3f9] align-middle">
                        <div>{getCampusLabel(student.campusId)}</div>
                        <div className="text-xs text-gray-500">
                          {student.className || student.classId || "-"} (
                          {student.section || "-"})
                        </div>
                      </td>
                      <td className="py-3 px-3.5 border-b border-[#eef3f9] align-middle text-[#0f6e56] font-semibold">
                        {student.paidMonths.join(", ")}
                      </td>
                      <td className="py-3 px-3.5 border-b border-[#eef3f9] align-middle">
                        {student.payments.map((payment) => (
                          <div key={`${payment.month}-${payment.year}`}>
                            {payment.month}:{" "}
                            {getCampusLabel(payment.receivedAtCampusId)}
                          </div>
                        ))}
                      </td>
                      <td className="py-3 px-3.5 border-b border-[#eef3f9] align-middle">
                        {new Date(student.latestPaidDate).toLocaleDateString(
                          "en-PK",
                        )}
                      </td>
                      <td className="py-3 px-3.5 border-b border-[#eef3f9] align-middle text-center">
                        {student.paymentCount}
                      </td>
                      <td className="py-3 px-3.5 border-b border-[#eef3f9] align-middle text-right font-bold text-[#0f6e56]">
                        {formatCurrency(student.totalPaid)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default FeeManagement;
