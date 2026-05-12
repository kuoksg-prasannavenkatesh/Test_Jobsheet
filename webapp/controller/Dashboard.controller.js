sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/m/MessageToast",
    "sap/m/MessageBox",
    "sap/ui/model/Sorter",
    "kuokjobsheet/utils/SubmitLogic",
    "sap/base/util/UriParameters",
    "kuokjobsheet/model/api"
], function (Controller, JSONModel, Filter, FilterOperator, MessageToast, MessageBox, Sorter, UrlUtils, UriParameters, API) {
    "use strict";

    const BASIC_USER = API.USER_NAME;
    const BASIC_PASS = API.PASSWORD;
    const TOKEN_URL = API.TOKEN_URL;
    const WF_BASE = API.WF_BASE;
    const CLIENT_ID = API.CLIENT_ID;
    const CLIENT_SECRET = API.CLIENT_SECRET;
    const BASE_URL = API.BASE_URL;
    const WF_DEFINITION_ID = API.WF_DEFINITION_ID;
    const JS_API_URL = BASE_URL + API.JOBSHEET_DATA;

    // ─── Jobsheet distinct emp_no endpoint ───────────────────────────────────
    const JS_EMP_URL = BASE_URL + API.JOBSHEET_DATA +"?$select=emp_no&distinct=true";

    // ─── Shared helpers ───────────────────────────────────────────────────────
    function basicHeaders() {
        return {
            "Authorization": "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS),
            "Accept": "application/json"
        };
    }

    function chunkArray(arr, size) {
        const chunks = [];
        for (let i = 0; i < arr.length; i += size) chunks.push(arr.slice(i, i + size));
        return chunks;
    }

    return Controller.extend("kuokjobsheet.controller.Dashboard", {

        // ================================================================
        // INIT
        // ================================================================

        onInit: function () {
            const oUriParams = UriParameters.fromQuery(window.location.search);
            const oRouter = this.getOwnerComponent().getRouter();

    // Runs every time Dashboard route is opened
    oRouter.getRoute("dashboard").attachPatternMatched(this._onDashboardShow, this);
            this._userEmail = oUriParams.get("email");
            this._userRole = oUriParams.get("role");
            sessionStorage.setItem("UserRole", this._userRole);

            var oMain = new JSONModel({
                userRole: this._userRole,
                timesheetRecords: [],
                timesheetRecords_original: [],
                filteredTimesheetRecords: [],
                paginatedTimesheetRecords: [],
                jobsheetRecords_original: [],
                filteredJobsheetRecords: [],
                paginatedJobsheetRecords: [],
                authorisedJobsheetRecords: [],
                companyCodes: [],
                shiftCodes: [],
                timesheetPagination: { currentPage: 1, itemsPerPage: 5, totalPages: 0, totalItems: 0 },
                jobsheetPagination: { currentPage: 1, itemsPerPage: 5, totalPages: 0, totalItems: 0 },
                ui: { hasTimesheetSelection: false, hasJobsheetSelection: false, selectedTimesheetId: null }
            });
            this.getView().setModel(oMain);

            var oTiles = new JSONModel({ pendingApprovals: 0, approved: 0, rejected: 0, pendingSubmission: 0 });
            this.getView().setModel(oTiles, "tiles");

            // ── Timesheet filter state ────────────────────────────────────
            this._timesheetSearchQuery = "";
            this._timesheetFilter = "";
            this._timesheetAuthorizationData = null;
            this._timesheetDateFrom = null;
            this._timesheetDateTo = null;
            this._timesheetShiftFilter = "All";
            this._timesheetCompanyFilter = "All";
            this._timesheetDepartmentFilter = []; // ← NEW: holds selected dept kostl keys
            this._timesheetAllocationFilter = "All"; // ← NEW: allocation filter (All/FULL/PAR/NALL)

            // ── Department model for timesheet dept filter dropdown ────────
            var oDeptModel = new JSONModel({ results: [] });
            oDeptModel.setSizeLimit(1000);
            this.getView().setModel(oDeptModel, "department");


            // ── Jobsheet state ────────────────────────────────────────────
            //
            // PAGINATION FLOW (new approach):
            // ─────────────────────────────────────────────────────────────
            // Step 1: Fetch ALL distinct emp_no from Jobsheet API (JS_EMP_URL)
            // Step 2: Fetch ALL distinct emp_no from Timesheet API (with auth filter)
            // Step 3: Intersect both sets → _matchedEmpNos
            // Step 4: Build OData filter from _matchedEmpNos → _jobsheetBaseFilter
            // Step 5: Use _jobsheetBaseFilter for $count + paginated $skip/$top calls
            //
            // This ensures we only show jobsheets for employees that appear
            // in BOTH the jobsheet DB and the current user's authorised timesheet scope.
            // ─────────────────────────────────────────────────────────────
            this._jsAllEmpNos = [];   // emp_nos from Jobsheet API
            this._tsAllEmpNos = [];   // emp_nos from Timesheet API (auth-filtered)
            this._matchedEmpNos = [];   // intersection of the two
            this._jobsheetBaseFilter = "";   // OData filter built from _matchedEmpNos
            this._jobsheetStatusFilter = "All";
            this._jobsheetDateFrom = null;
            this._jobsheetDateTo = null;
            this._jobsheetCompanyFilter = "All";
            this._jobsheetSearchQuery = "";
            this._jobsheetDepartmentFilter = [];
            this._jobsheetDirectMode = false; // true when showing single-employee (row-press) data

            
            this._loadShiftMasters();

            this.getView().getModel().setProperty("/filteredTimesheetRecords", []);
            this.getView().getModel().setProperty("/filteredJobsheetRecords", []);
            this.getView().getModel().setProperty("/authorisedJobsheetRecords", []);
            this._setJobsheetHeaderButtonsEnabled(false);
            this._setTimesheetBulkSubmitEnabled(false);
            this._setupColumnReordering();
        },

        _onDashboardShow: function () {
    this._checkAuthorizationAndLoadData();

},

        _setBusy: function (bBusy) {
    var oTsTable = this.byId("uid_table_timesheet");
    var oJsTable = this.byId("uid_table_jobsheet");

    if (oTsTable) oTsTable.setBusy(bBusy);
    if (oJsTable) oJsTable.setBusy(bBusy);
},

        formatDashboardTitle: function (sRole) {
            if (sRole === "PAX_JS_DATA_ENTRY_OFFCIER") return "Entry Officer Dashboard";
            if (sRole === "PAX_JS_DATA_ENTRY_OFFCIER_RSC") return "RSC Entry Officer Dashboard";
            return "Requestor Dashboard";
        },

        // ================================================================
        // COLUMN REORDERING
        // ================================================================

        _setupColumnReordering: function () {
            var oTable = this.byId("uid_table_jobsheet");
            if (!oTable) return;
            oTable.addEventDelegate({
                onAfterRendering: function () {
                    oTable.getColumns().forEach(function (oColumn, iIndex) {
                        var oDomRef = oColumn.getDomRef();
                        if (!oDomRef) return;
                        oDomRef.setAttribute("draggable", "true");
                        oDomRef.style.cursor = "move";
                        oDomRef.addEventListener("dragstart", function (e) {
                            e.dataTransfer.effectAllowed = "move";
                            e.dataTransfer.setData("text/plain", iIndex);
                        }.bind(this));
                        oDomRef.addEventListener("dragover", function (e) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; });
                        oDomRef.addEventListener("drop", function (e) {
                            e.preventDefault();
                            var iFrom = parseInt(e.dataTransfer.getData("text/plain"));
                            if (iFrom !== iIndex) this._reorderColumn(iFrom, iIndex);
                        }.bind(this));
                    }.bind(this));
                }.bind(this)
            });
        },

        _reorderColumn: function (iFromIndex, iToIndex) {
            var oTable = this.byId("uid_table_jobsheet");
            if (!oTable) return;
            var oCol = oTable.getColumns()[iFromIndex];
            oTable.removeColumn(oCol);
            oTable.insertColumn(oCol, iToIndex);
            oTable.getItems().forEach(function (oItem) {
                var oCell = oItem.getCells()[iFromIndex];
                oItem.removeCell(oCell);
                oItem.insertCell(oCell, iToIndex);
            });
            MessageToast.show("Column moved successfully");
        },

        // ================================================================
        // AUTHORIZATION
        // ================================================================

        _checkAuthorizationAndLoadData: function () {
            if (!this._userEmail || !this._userRole) {
                MessageBox.error("Missing email or role in URL parameters.");
                return;
            }

            if (this._userRole === "PAX_JS_DATA_ENTRY_OFFCIER") {

                const authUrl = `${BASE_URL}${API.AUTHORIZATION}` +
                    `?$filter=Email eq '${encodeURIComponent(this._userEmail)}' and BtpRoleName eq '${encodeURIComponent(this._userRole)}'`;

                fetch(authUrl, { method: "GET", headers: basicHeaders() })
                    .then(r => { if (!r.ok) throw new Error("Auth API Error: " + r.status); return r.json(); })
                    .then(oData => {
                        const results = oData?.d?.results ?? [];
                        if (!results.length) { MessageBox.error("No authorization found for this user and role."); return; }

                        const bukrsSet = new Set();
                        const authorizationData = [];  // ← CHANGED: Was "new Set()", now Array
                        results.forEach(rec => {
                            if (rec.Active === "X" && (rec.Action === "01-Add or Create" || rec.Action === "02-Change") && rec.Bukrs) {
                                bukrsSet.add(rec.Bukrs);
                                authorizationData.push({ Bukrs: rec.Bukrs, Kostl: rec.Kostl });  // ← CHANGED: push instead of add
                            }
                        });

                        if (!bukrsSet.size) { MessageBox.error("No active authorization records found."); return; }

                        sessionStorage.setItem("Auth", JSON.stringify([...bukrsSet]));

                       // ← NEW: Store full authorization data for company filtering
                        this._fullAuthorizationData = authorizationData;

                        this._buildDepartmentsFromAuth(authorizationData);

                        

                        this._loadDummyTimesheets(authorizationData);


if (!this._jobsheetBaseFilter) {
    setTimeout(() => {
        this._initJobsheetPipeline(
            this._buildAuthFilterString(authorizationData)
        );
    }, 0);
}

                        const s = "?$filter=" + [...bukrsSet].map(b => `bukrs eq '${b}'`).join(" or ");
                        this._loadCompanyCodes(s);
                    })
                    .catch(err => { console.error(err); MessageBox.error("Failed to check authorization: " + err.message); });

            } else {
                const email = this._formatODataString(this._userEmail);
                const empApiUrl = `${BASE_URL}${API.EMPLOYEE_MASTER}?$filter=compemail eq '${email}' or personalemail eq '${email}'`;

                fetch(empApiUrl, { method: "GET", headers: basicHeaders() })
                    .then(r => { if (!r.ok) throw new Error("Employee API Error: " + r.status); return r.json(); })
                    .then(oData => {
                        const results = oData?.d?.results ?? [];
                        if (!results.length) { MessageBox.error("No employee record found for this email."); return; }

                        sessionStorage.setItem("SubconJobsheetCompanyCode", results[0].suppl_no || "");

                        let filters = [];
                        results.forEach(rec => {
                            if (rec.subcon_code && rec.subcon_name)
                                filters.push(`(subcon_code eq '${this._formatODataString(rec.subcon_code)}' and subcon_name eq '${this._formatODataString(rec.subcon_name)}')`);
                        });
                        if (!filters.length) { MessageBox.error("No subcontractor mapping found."); return; }

                        this._subconFilterString = filters.join(" or ");
this._loadDummyTimesheets(this._subconFilterString);
this._loadCompanyCodes("");
this._initJobsheetPipeline(this._subconFilterString);
                    })
                    .catch(err => { console.error(err); MessageBox.error("Failed to fetch employee details: " + err.message); });
            }
        },

        _buildDepartmentsFromAuth: function (authorizationData) {
    if (!authorizationData || !authorizationData.length) {
        this.getView().getModel("department").setProperty("/results", []);
        return;
    }

    const seen = new Set();

    const aDept = authorizationData
        .filter(a => a.Kostl) // ignore empty
        .map(a => {
            const key = a.Bukrs + "_" + a.Kostl;

            if (seen.has(key)) return null;
            seen.add(key);

            return {
                kostl: a.Kostl,
                bukrs: a.Bukrs,
                // ⚠️ No ltext available from auth → fallback
                ltext: a.Kostl
            };
        })
        .filter(Boolean);

    this.getView().getModel("department").setProperty("/results", aDept);
},

        _formatODataString: function (value) {
            if (!value) return "";
            return encodeURIComponent(value.replace(/'/g, "''"));
        },

       _getFilteredAuthorizationData: function () {
    if (this._userRole !== "PAX_JS_DATA_ENTRY_OFFCIER") {
        return this._subconFilterString || this._timesheetFilter || "";
    }
    const selectedCompany = this._timesheetCompanyFilter || "All";
    if (!this._fullAuthorizationData || !Array.isArray(this._fullAuthorizationData)) {
        return [];
    }
    if (selectedCompany === "All") return this._fullAuthorizationData;
    return this._fullAuthorizationData.filter(auth => auth.Bukrs === selectedCompany);
},

        // ================================================================
        // TIMESHEET – count (independent, non-blocking)
        // ================================================================

        _loadTimesheetCount: function (sFilter) {
            var that = this;
            fetch(BASE_URL + `${API.TIMESHEET}?$filter=${sFilter}&$count=true`,
                { method: "GET", headers: basicHeaders() })
                .then(r => r.json())
                .then(data => {
                    var oModel = that.getView().getModel();
                    var iPerPage = oModel.getProperty("/timesheetPagination/itemsPerPage") || 5;
                    var iTotal = parseInt(data?.count || "0", 10);
                    oModel.setProperty("/timesheetPagination/totalItems", iTotal);
                    oModel.setProperty("/timesheetPagination/totalPages", Math.ceil(iTotal / iPerPage) || 1);
                })
                .catch(err => console.error(" [TS COUNT]", err));
        },

        // ================================================================
        // TIMESHEET – main page loader  (server-side $skip / $top)
        // ================================================================

        _loadDummyTimesheets: function (authorizationData, page, itemsPerPage) {
            var that = this;

            if (!authorizationData || (Array.isArray(authorizationData) && authorizationData.length === 0)) {
    this.getView().getModel().setProperty("/timesheetRecords", []);
    this.getView().getModel().setProperty("/paginatedTimesheetRecords", []);
    MessageToast.show("No authorized data");
    return;
}

            let filterString = "";
            if (this._userRole === "PAX_JS_DATA_ENTRY_OFFCIER") {
                const unique = Array.from(new Set(authorizationData.map(a => JSON.stringify(a)))).map(s => JSON.parse(s));
                filterString = unique.map(({ Bukrs, Kostl }) => `(emp_cocode eq '${Bukrs}' and cc_code eq '${Kostl}')`).join(" or ");
            } else {
                filterString = authorizationData;
            }

            this._timesheetFilter = filterString;
            this._timesheetAuthorizationData = authorizationData;

            var iPage = page || 1;
            var oModel = this.getView().getModel();
            var iPerPage = itemsPerPage || oModel.getProperty("/timesheetPagination/itemsPerPage") || 5;
            var iSkip = (iPage - 1) * iPerPage;

            // On first load fire TS count + jobsheet pipeline in parallel
           // Always update count when loading fresh page 1
if (iPage === 1) {
    this._loadTimesheetCount(filterString);
}

            var sUrl = BASE_URL + `${API.TIMESHEET}?$filter=${filterString}&$skip=${iSkip}&$top=${iPerPage}`;
            this._setBusy(true);

            fetch(sUrl, { method: "GET", headers: basicHeaders() })
                .then(r => { if (!r.ok) throw new Error("TS Data Error: " + r.status); return r.json(); })
                .then(function (data) {
                    var aFormatted = that._formatTimesheetResults(data?.d?.results || []);
                    var finalData = [], empNoList = [], seen = new Set();

                    if (that._userRole === "PAX_JS_DATA_ENTRY_OFFCIER") {
                        authorizationData.forEach(auth => {
                            if (!auth.Kostl?.trim()) return;
                            aFormatted.forEach(item => {
                                if (item.companyCode === auth.Bukrs && item.costCentreCode === auth.Kostl) {
                                    var k = `${item.employeeNo}_${item.clockDate}`;
                                    if (!seen.has(k)) { seen.add(k); finalData.push(item); empNoList.push(item.employeeNo); }
                                }
                            });
                        });
                    } else {
                        aFormatted.forEach(item => {
                            var k = `${item.employeeNo}_${item.clockDate}`;
                            if (!seen.has(k)) { seen.add(k); finalData.push(item); empNoList.push(item.employeeNo); }
                        });
                    }

                    var totalItems = oModel.getProperty("/timesheetPagination/totalItems");

// fallback if count not ready
if (!totalItems || totalItems === 0) {
    totalItems = finalData.length;
}

oModel.setProperty("/timesheetPagination", {
    currentPage: iPage,
    itemsPerPage: iPerPage,
    totalPages: Math.ceil(totalItems / iPerPage) || 1,
    totalItems: totalItems
});
                    oModel.setProperty("/paginatedTimesheetRecords", finalData);
                    oModel.setProperty("/timesheetRecords_original", finalData);
                    oModel.setProperty("/timesheetRecords", finalData);
                    oModel.setProperty("/filteredTimesheetRecords", finalData);
                    oModel.setProperty("/authorisedJobsheetRecords", empNoList);
                })
                .catch(err => { console.error("TS fetch:", err); MessageBox.error("Failed to load timesheets: " + err.message); })
                .finally(() => that._setBusy(false));
        },

        _formatTimesheetResults: function (aResults) {
            var that = this;
            return aResults.map(function (item) {
                return {
                    timesheetId: item.emp_no || "",
                    employeeCardNum: item.emp_cardnum || "",
                    status: item.status_js?.trim() !== "" ? item.status_js : "Pending",
                    employeeNo: item.emp_no || "",
                    employeeName: item.emp_name || "",
                    companyCode: that._userRole === "PAX_JS_DATA_ENTRY_OFFCIER" ? item.emp_cocode || "" : item.subcon_code || "",
                    companyName: that._userRole === "PAX_JS_DATA_ENTRY_OFFCIER" ? item.emp_comp_name || "" : item.subcon_name || "",
                    skillSetCode: item.skill_set_code || "",
                    departmentCode: item.dept_code || "",
                    departmentName: item.dept_name || "",
                    costCentreCode: item.cc_code || "",
                    costCentreName: "",
                    otGroupCode: item.ot_grp_code || "",
                    clockDate: that._formatODataDate(item.clock_date),
                    day: item.day_js || "",
                    shiftCode: item.shift_code || "",
                    readerNoIn: item.reader_no_in || "",
                    oTimeIn: item.time_in || "",
                    oTimeOut: item.time_out || "",
                    normalHrs: Number(item.normal_hrs) || 0,
                    ot1: Number(item.ot1_0) || 0,
                    ot1_5: Number(item.ot1_5) || 0,
                    ot2: Number(item.ot2_0) || 0,
                    ot3: Number(item.ot3_0) || 0,
                    ot4: Number(item.ot4_0) || 0,
                    otHoursNoOt: Number(item.ot_hrs_non_ot) || 0,
                    leave: item.leave_js || "",
                    workThrough: item.work_through || "",
                    publicHoliday: item.ph || "",
                    approvedByEmpNo: item.ts_approved_by || "",
                    approvedByEmpName: "",
                    approvedDate: item.ts_approved_date || "",
                    approvedTime: item.ts_approved_time || ""
                };
            });
        },

        // ================================================================
        // TIMESHEET – page navigation helpers
        // ================================================================

        _loadTimesheetPage: function (iPage) {
            // If any filter is active, always go through the filter path
            // so that company/shift/date/search filters are preserved on pagination
            var bHasActiveFilter =
            (this._timesheetCompanyFilter && this._timesheetCompanyFilter !== "All") ||
            (this._timesheetShiftFilter && this._timesheetShiftFilter !== "All") ||
            this._timesheetDateFrom ||
            this._timesheetDateTo ||
            (this._timesheetSearchQuery && this._timesheetSearchQuery.trim() !== "") ||
            // ← NEW: department filter active
            (this._timesheetDepartmentFilter && this._timesheetDepartmentFilter.length > 0) ||
            // ← NEW: allocation filter active
            (this._timesheetAllocationFilter && this._timesheetAllocationFilter !== "All");

            if (bHasActiveFilter) {
                this._loadTimesheetPageWithFilters(iPage);
            } else {
                var iPerPage = this.getView().getModel().getProperty("/timesheetPagination/itemsPerPage") || 5;
                this._loadDummyTimesheets(this._timesheetAuthorizationData, iPage, iPerPage);
            }
        },

        _loadTimesheetPageWithFilters: function (iPage) {
            var that = this;
            var oModel = this.getView().getModel();
            var iPerPage = oModel.getProperty("/timesheetPagination/itemsPerPage") || 5;
            var iSkip = (iPage - 1) * iPerPage;

            //  KEY FIX: Get FILTERED authorization data based on company selection
           var filteredAuthData = this._getFilteredAuthorizationData();

if (!filteredAuthData ||
    (Array.isArray(filteredAuthData) && filteredAuthData.length === 0) ||
    (typeof filteredAuthData === "string" && !filteredAuthData.trim())) {
    var oModel = this.getView().getModel();
    var iPerPage = oModel.getProperty("/timesheetPagination/itemsPerPage") || 5;

    oModel.setProperty("/paginatedTimesheetRecords", []);
    oModel.setProperty("/filteredTimesheetRecords", []);
    oModel.setProperty("/timesheetRecords", []);
    oModel.setProperty("/timesheetRecords_original", []);

    oModel.setProperty("/timesheetPagination", {
        currentPage: 1,
        itemsPerPage: iPerPage,
        totalPages: 0,
        totalItems: 0
    });

    MessageToast.show("No authorized records found");
    return; // 🚨 CRITICAL: stop execution
}

             //  Build the BASE FILTER from filtered authorization data
            let sBase = "";
if (this._userRole === "PAX_JS_DATA_ENTRY_OFFCIER") {

    const unique = Array.from(new Set(filteredAuthData.map(a => JSON.stringify(a))))
        .map(s => JSON.parse(s));

    var aSelectedDepts = this._timesheetDepartmentFilter || [];

    if (aSelectedDepts.length > 0) {
        sBase = unique
            .filter(a => aSelectedDepts.includes(a.Kostl))
            .map(a => `(emp_cocode eq '${a.Bukrs}' and cc_code eq '${a.Kostl}')`)
            .join(" or ");
    } else {
        sBase = unique
            .map(a => `(emp_cocode eq '${a.Bukrs}' and cc_code eq '${a.Kostl}')`)
            .join(" or ");
    }

} else {
    // RSC: filteredAuthData is already the subcon OData filter string
    sBase = filteredAuthData;
}

            var aExtra = [];

            // ── Shift filter ──────────────────────────────────────────────
            if (this._timesheetShiftFilter && this._timesheetShiftFilter !== "All")
                aExtra.push(`shift_code eq '${this._timesheetShiftFilter}'`);

            // ── Date range filters ────────────────────────────────────────
            if (this._timesheetDateFrom) {
                var df = this._timesheetDateFrom;
                aExtra.push(`clock_date ge datetime'${df.getFullYear()}-${String(df.getMonth() + 1).padStart(2, "0")}-${String(df.getDate()).padStart(2, "0")}T00:00:00'`);
            }
            if (this._timesheetDateTo) {
                var dt = this._timesheetDateTo;
                aExtra.push(`clock_date le datetime'${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}T00:00:00'`);
            }

            // ── Search: server-side OR across all relevant TS fields ──────
            // Split query into tokens by spaces, hyphens, underscores so that
            // values like "DA11-PR-004" or "Steel Works" match correctly.
            // Each token is checked across all fields with OR, then tokens are AND-ed.
            var sRawQuery = (this._timesheetSearchQuery || "").trim();
            if (sRawQuery) {
                var aTsSearchFields = [
                    "emp_name",          // Employee Name
                    "emp_no",            // Employee No
                    "emp_cardnum",       // Employee Card Num
                    "emp_cocode",        // Company Code (PAX officer)
                    "emp_comp_name",     // Company Name (PAX officer)
                    "subcon_code",       // Company Code (RSC/subcon)
                    "subcon_name",       // Company Name (RSC/subcon)
                    "skill_set_code",    // Skill Set Code
                    "dept_code",         // Department Code
                    "dept_name",         // Department Name
                    "cc_code",           // Cost Centre Code
                    "ot_grp_code",       // Overtime Group Code
                    "day_js",            // Day
                    "shift_code",        // Shift Code
                    "status_js",         // Status
                    "leave_js",          // Leave
                    "work_through"       // WorkThrough
                ];

                // Split on spaces, hyphens, underscores — filter out empty tokens
                var aTokens = sRawQuery
                    .split(/[\s\-_]+/)
                    .map(t => t.replace(/'/g, "''").trim())
                    .filter(t => t.length > 0);

                // For each token: build OR clause across all fields
                // Then AND all token clauses together
                // e.g. "DA11-PR-004" → (substringof('DA11',f) or ...) and (substringof('PR',f) or ...) and (substringof('004',f) or ...)
                var aTsTokenClauses = aTokens.map(function (sToken) {
                    var sFieldOr = aTsSearchFields
                        .map(f => "substringof('" + sToken + "'," + f + ")")
                        .join(" or ");
                    return "(" + sFieldOr + ")";
                });

                if (aTsTokenClauses.length > 0) {
                    aExtra.push("(" + aTsTokenClauses.join(" and ") + ")");
                }
            }
            // ── Allocation filter — mirrors Reports._buildTimesheetFilter logic ────
            // FULL = fully allocated, PAR = partially, NALL/blank = not allocated
            if (this._timesheetAllocationFilter && this._timesheetAllocationFilter !== "All") {
                var sAlloc = this._timesheetAllocationFilter;
                if (sAlloc === "NALL") {
                    // Not Allocated: blank or explicit NALL (same as Reports page)
                    aExtra.push("(allocation eq '' or allocation eq 'NALL')");
                } else if (sAlloc === "PAR") {
                    aExtra.push("allocation eq 'PAR'");
                } else if (sAlloc === "FULL") {
                    aExtra.push("allocation eq 'FULL'");
            }
}
            //  Final filter: base auth filter + extra conditions
            var sFinal = aExtra.length ? `(${sBase}) and (${aExtra.join(" and ")})` : sBase;
            var sCountUrl = BASE_URL + `${API.TIMESHEET}?$filter=${sFinal}&$count=true`;
            var sDataUrl = BASE_URL + `${API.TIMESHEET}?$filter=${sFinal}&$skip=${iSkip}&$top=${iPerPage}`;

            this._setBusy(true);

            Promise.all([
                fetch(sCountUrl, { method: "GET", headers: basicHeaders() }).then(r => r.json()),
                fetch(sDataUrl, { method: "GET", headers: basicHeaders() }).then(r => r.json())
            ])
                .then(function ([cntData, pgData]) {
                    var iTotal = parseInt(cntData?.count || "0", 10);
                    var iTotalPages = Math.ceil(iTotal / iPerPage) || 1;
                    var aFormatted = that._formatTimesheetResults(pgData?.d?.results || []);
                   var finalData = aFormatted;
var empNoList = aFormatted.map(item => item.employeeNo);

                    oModel.setProperty("/timesheetPagination", { currentPage: iPage, itemsPerPage: iPerPage, totalPages: iTotalPages, totalItems: iTotal });
                    oModel.setProperty("/paginatedTimesheetRecords", finalData);
                    oModel.setProperty("/timesheetRecords_original", finalData);
                    oModel.setProperty("/timesheetRecords", finalData);
                    oModel.setProperty("/filteredTimesheetRecords", finalData);
                    oModel.setProperty("/authorisedJobsheetRecords", empNoList);
                })
                .catch(err => { console.error("TS filter:", err); MessageBox.error("Failed to load timesheets: " + err.message); })
                .finally(() => that._setBusy(false));
        },

        // ================================================================
        // TIMESHEET – filter events
        // ALL filter state is read ONLY when user clicks "Apply Filter".
        // No liveChange / search / change events fire from filter fields.
        // ================================================================

        // No-op stub kept so any old XML binding doesn't crash
        onTimesheetSearch: function () { },

       onTimesheetApplyFilter: function () {
            // Read ALL filter field values at the moment the button is clicked
            this._timesheetDateFrom = this.byId("uid_timesheet_date_from")?.getDateValue() || null;
            this._timesheetDateTo = this.byId("uid_timesheet_date_to")?.getDateValue() || null;
            this._timesheetShiftFilter = this.byId("uid_timesheet_shift_filter")?.getSelectedKey() || "All";
            this._timesheetCompanyFilter = this.byId("uid_timesheet_company_filter")?.getSelectedKey() || "All";
            // ← NEW: read selected department keys
            this._timesheetDepartmentFilter = this.byId("uid_timesheet_dept_filter")?.getSelectedKeys() || [];
            // ← NEW: read allocation filter value at button-click time
            this._timesheetAllocationFilter = this.byId("uid_timesheet_allocation_filter")?.getSelectedKey() || "All";
            // Read search field value at button-click time
            this._timesheetSearchQuery = (this.byId("uid_search_timesheet")?.getValue() || "").trim();
            this.getView().getModel().setProperty("/timesheetPagination/currentPage", 1);
            this._loadTimesheetPageWithFilters(1);
            MessageToast.show("Timesheet filters applied");
        },

        onTimesheetClearFilter: function () {

    // Clear UI
    var aDateFields = ["uid_timesheet_date_from", "uid_timesheet_date_to"];
    aDateFields.forEach(id => { if (this.byId(id)) this.byId(id).setValue(""); });

    if (this.byId("uid_search_timesheet")) this.byId("uid_search_timesheet").setValue("");
    if (this.byId("uid_timesheet_shift_filter")) this.byId("uid_timesheet_shift_filter").setSelectedKey("All");
    if (this.byId("uid_timesheet_company_filter")) this.byId("uid_timesheet_company_filter").setSelectedKey("All");
    // ← NEW: clear department filter
    if (this.byId("uid_timesheet_dept_filter")) this.byId("uid_timesheet_dept_filter").setSelectedKeys([]);
    // ← NEW: clear allocation filter
    if (this.byId("uid_timesheet_allocation_filter")) this.byId("uid_timesheet_allocation_filter").setSelectedKey("All");


    // Reset state
    this._timesheetSearchQuery = "";
    this._timesheetDateFrom = null;
    this._timesheetDateTo = null;
    this._timesheetShiftFilter = "All";
    this._timesheetCompanyFilter = "All";
    this._timesheetDepartmentFilter = []; // ← NEW
    this._timesheetAllocationFilter = "All"; // ← NEW


    this.getView().getModel().setProperty("/timesheetPagination/currentPage", 1);

    // 🔒 Get fresh authorization
    var authData = this._getFilteredAuthorizationData();

    if (!authData || authData.length === 0) {
        MessageToast.show("No authorized records found");
        return;
    }
    var oModel = this.getView().getModel();

// ✅ FULL RESET of pagination
oModel.setProperty("/timesheetPagination", {
    currentPage: 1,
    itemsPerPage: oModel.getProperty("/timesheetPagination/itemsPerPage") || 5,
    totalPages: 0,
    totalItems: 0
});

// ✅ Clear old data (important)
oModel.setProperty("/paginatedTimesheetRecords", []);
oModel.setProperty("/filteredTimesheetRecords", []);
oModel.setProperty("/timesheetRecords", []);
oModel.setProperty("/timesheetRecords_original", []);

    // Reload timesheet FIRST
    this._loadDummyTimesheets(authData, 1);

    // THEN trigger jobsheet pipeline using updated filter
    // (no timeout, no race condition)
    this._initJobsheetPipeline(
        this._buildAuthFilterString(authData)
    );

    MessageToast.show("Timesheet filters cleared");
},

        // ================================================================
        // TIMESHEET – pagination events
        // ================================================================

        onTimesheetItemsPerPageChange: function (oEvent) {
            var iPerPage = parseInt(oEvent.getParameter("selectedItem").getKey(), 10);
            var oModel = this.getView().getModel();
            oModel.setProperty("/timesheetPagination/itemsPerPage", iPerPage);
            oModel.setProperty("/timesheetPagination/totalPages",
                Math.ceil((oModel.getProperty("/timesheetPagination/totalItems") || 0) / iPerPage) || 1);
            this._loadTimesheetPage(1);
        },
        onTimesheetFirstPage: function () { this._loadTimesheetPage(1); },
        onTimesheetPreviousPage: function () {
            var iCur = this.getView().getModel().getProperty("/timesheetPagination/currentPage");
            if (iCur > 1) this._loadTimesheetPage(iCur - 1);
        },
        onTimesheetNextPage: function () {
            var oModel = this.getView().getModel();
            var iCur = oModel.getProperty("/timesheetPagination/currentPage");
            var iTotal = oModel.getProperty("/timesheetPagination/totalPages");
            if (iCur < iTotal) this._loadTimesheetPage(iCur + 1);
        },
        onTimesheetLastPage: function () {
            this._loadTimesheetPage(this.getView().getModel().getProperty("/timesheetPagination/totalPages"));
        },
        onTimesheetPageNumberChange: function (oEvent) {
            var oModel = this.getView().getModel();
            var iNew = parseInt(oEvent.getParameter("value"), 10);
            var iTotal = oModel.getProperty("/timesheetPagination/totalPages");
            if (isNaN(iNew) || iNew < 1) iNew = 1; else if (iNew > iTotal) iNew = iTotal;
            this._loadTimesheetPage(iNew);
        },
        _applyTimesheetSearchAndPagination: function () { },

        // ================================================================
        // COMPANY CODES / SHIFT MASTERS
        // ================================================================

        _loadCompanyCodes: function (companyStr) {
            fetch(BASE_URL + API.COMPANY_CODE + companyStr, { method: "GET", headers: basicHeaders() })
                .then(r => r.json())
                .then(oData => {
                    var aCC = (oData?.d?.results || []).map(item => ({ key: item.bukrs, text: `${item.bukrs} - ${item.butxt || ""}` }));
                    aCC.unshift({ key: "All", text: "All" });
                    this.getView().getModel().setProperty("/companyCodes", aCC);
                })
                .catch(err => console.error("Company Code Load Error:", err));
        },

        _loadShiftMasters: function () {
            fetch(BASE_URL + API.SHIFT_MASTER, { method: "GET", headers: basicHeaders() })
                .then(r => r.json())
                .then(oData => {
                    var seen = {}, aShift = [];
                    (oData?.d?.results || []).forEach(item => {
                        if (item.shift_code && !seen[item.shift_code]) {
                            seen[item.shift_code] = true;
                            aShift.push({ key: item.shift_code, text: item.shift_code });
                        }
                    });
                    aShift.sort((a, b) => a.text.localeCompare(b.text));
                    aShift.unshift({ key: "All", text: "All" });
                    this.getView().getModel().setProperty("/shiftCodes", aShift);
                })
                .catch(err => console.error("Shift Master Load Error:", err));
        },

         // ================================================================
        // DEPARTMENT – load departments for timesheet dept filter
        // Mirrors Reports._loadDepartments — uses same API.DEPARTMENT endpoint
        // Called on init with allowed Bukrs, and again when company changes
        // ================================================================

        _loadDashboardDepartments: function (aBukrs) {
            var that = this;

            if (!aBukrs || aBukrs.length === 0) {
                this.getView().getModel("department").setProperty("/results", []);
                return;
            }

            var sBukrsFilter = aBukrs
                .map(function (b) { return "bukrs eq '" + b + "'"; })
                .join(" or ");

            var sUrl = BASE_URL + API.DEPARTMENT +
                "?$filter=" + encodeURIComponent(sBukrsFilter);

            fetch(sUrl, { method: "GET", headers: basicHeaders() })
                .then(function (r) { return r.json(); })
                .then(function (oData) {
                    var aResults = (oData?.d?.results || []).map(function (item) {
                        return {
                            kostl: item.kostl,
                            ltext: item.ltext,
                            bukrs: item.bukrs
                        };
                    });
                    that.getView().getModel("department").setProperty("/results", aResults);
                })
                .catch(function (err) {
                    console.error("Dashboard department load error:", err);
                });
        },

         // ================================================================
        // TIMESHEET COMPANY CHANGE — reload departments for selected company
        // Triggered by selectionChange on uid_timesheet_company_filter
        // ================================================================

        onTimesheetCompanyChange: function () {
            var sSelectedCompany = this.byId("uid_timesheet_company_filter")?.getSelectedKey() || "All";

            // Clear existing department selection when company changes
            var oDeptCtrl = this.byId("uid_timesheet_dept_filter");
            if (oDeptCtrl) { oDeptCtrl.setSelectedKeys([]); }
            this._timesheetDepartmentFilter = [];

            // Determine which Bukrs to load departments for
            var aBukrs = [];
            if (sSelectedCompany === "All") {
                // All authorized Bukrs
                if (this._fullAuthorizationData) {
                    aBukrs = [...new Set(this._fullAuthorizationData.map(a => a.Bukrs))];
                }
            } else {
                aBukrs = [sSelectedCompany];
            }

            var aAuth = this._fullAuthorizationData || [];

if (sSelectedCompany !== "All") {
    aAuth = aAuth.filter(a => a.Bukrs === sSelectedCompany);
}

this._buildDepartmentsFromAuth(aAuth);
        },

        // ================================================================
        // BUILD DEPT FILTER — combines company + department into OData filter
        // Mirrors Reports._buildDeptCompanyFilter
        // aBukrs: array of company codes
        // aDepts: array of selected kostl (department codes)
        // ================================================================

        _buildDashboardDeptFilter: function (aBukrs, aDepts) {
            var aParts = [];
            var aDeptData = this.getView().getModel("department").getProperty("/results") || [];

            // Build a map of kostl → bukrs for dept→company lookup
            var map = {};
            aDeptData.forEach(function (d) { map[d.kostl] = d.bukrs; });

            if (aDepts && aDepts.length > 0) {
                // Filter by specific departments — each paired with its company
                aDepts.forEach(function (sDept) {
                    var sBukrs = map[sDept];
                    if (sBukrs) {
                        aParts.push("(emp_cocode eq '" + sBukrs + "' and cc_code eq '" + sDept + "')");
                    }
                });
            } else if (aBukrs && aBukrs.length > 0) {
                // No specific dept selected — filter by company only
                aParts.push("(" + aBukrs.map(function (b) {
                    return "emp_cocode eq '" + b + "'";
                }).join(" or ") + ")");
            }

            return aParts.length ? "(" + aParts.join(" or ") + ")" : "";
        },

        // ================================================================
        // UTILITY
        // ================================================================

        _moveMinusToFront: function (v) {
            if (v === null || v === undefined || v === "") return v;
            let s = String(v).trim().replace(/\s+/g, ""), neg = false;
            if (/^\d+(\.\d+)?-$/.test(s)) { neg = true; s = s.slice(0, -1); }
            else if (/^-\d+(\.\d+)?$/.test(s)) { neg = true; s = s.slice(1); }
            let n = parseFloat(s);
            if (isNaN(n)) return v;
            return (neg ? "-" : "") + n.toFixed(2);
        },

        // ================================================================
        // JOBSHEET PIPELINE – FULL 3-STEP INTERSECTION FLOW
        //
        // Step 1: Fetch ALL distinct emp_no from Jobsheet API
        // Step 2: Fetch ALL distinct emp_no from Timesheet API (auth-scoped)
        // Step 3: Intersect → build base filter → load page 1 + tile counts
        //
        // Called once on init and again after timesheet filter clear.
        // ================================================================

        _initJobsheetPipeline: async function (sTimesheetFilter) {
            try {
                // ── Step 1 & 2 in parallel ────────────────────────────────────
                const [jsEmpNos, tsEmpNos] = await Promise.all([
                    this._fetchJobsheetDistinctEmpNos(),
                    this._fetchTimesheetDistinctEmpNos(sTimesheetFilter)
                ]);

                // ── Step 3: Intersect ─────────────────────────────────────────
                const tsEmpSet = new Set(tsEmpNos);
                const matchedEmpNos = jsEmpNos.filter(e => tsEmpSet.has(e));

                this._jsAllEmpNos = jsEmpNos;
                this._tsAllEmpNos = tsEmpNos;
                this._matchedEmpNos = matchedEmpNos;
                this._jobsheetBaseFilter = this._buildEmpNoBaseFilter(matchedEmpNos);
                this._jobsheetDirectMode = false;

                if (!matchedEmpNos.length) {
                    const oModel = this.getView().getModel();
                    oModel.setProperty("/paginatedJobsheetRecords", []);
                    oModel.setProperty("/filteredJobsheetRecords", []);
                    oModel.setProperty("/jobsheetPagination", { currentPage: 1, itemsPerPage: oModel.getProperty("/jobsheetPagination/itemsPerPage") || 5, totalPages: 0, totalItems: 0 });
                    this.getView().getModel("tiles").setData({ pendingApprovals: 0, approved: 0, rejected: 0, pendingSubmission: 0 });
                    return;
                }

                // ── Step 4: Load page 1 and tile counts in parallel ───────────
                await Promise.all([
                    this._loadJobsheetPage(1),
                    this._updateTileCountsFromServer()
                ]);

            } catch (err) {
                MessageBox.error("Failed to initialise jobsheet data: " + err.message);
            }
        },

        // ── Fetch ALL distinct emp_no from the Jobsheet API ──────────────────
        _fetchJobsheetDistinctEmpNos: async function () {
            const res = await fetch(JS_EMP_URL, { method: "GET", headers: basicHeaders() });
            if (!res.ok) throw new Error("Jobsheet emp_no API Error: " + res.status);
            const data = await res.json();
            const empNos = (data?.d?.results || []).map(r => r.emp_no).filter(Boolean);
            return empNos;
        },

        // ── Fetch ALL distinct emp_no from the Timesheet API (auth-scoped) ───
        _fetchTimesheetDistinctEmpNos: async function (sTimesheetFilter) {
            if (!sTimesheetFilter) {
                return [];
            }
            const sUrl = BASE_URL +
                `${API.TIMESHEET}?$filter=${sTimesheetFilter}&$select=emp_no&distinct=true`;
            const res = await fetch(sUrl, { method: "GET", headers: basicHeaders() });
            if (!res.ok) throw new Error("Timesheet emp_no API Error: " + res.status);
            const data = await res.json();
            const empNos = (data?.d?.results || []).map(r => r.emp_no).filter(Boolean);
            return empNos;
        },

        // ================================================================
        // BUILD ODATA FILTER FROM EMP_NO LIST
        //
        // Groups of 30 OR-clauses joined by OR (URL-safe chunking).
        // "(emp_no eq 'A' or ... or emp_no eq 'Z') or (emp_no eq 'AA' or ...)"
        // ================================================================

        _buildEmpNoBaseFilter: function (empNos) {
            if (!empNos || !empNos.length) return "";
            const CHUNK = 30;
            return chunkArray(empNos, CHUNK)
                .map(chunk =>
                    "(" + chunk.map(e => `emp_no eq '${e}'`).join(" or ") + ")"
                )
                .join(" or ");
        },

        _addInvalidStatusExclusion: function (sFilter) {
    var sExclusion = "status_js ne 'INVALID'";
    if (!sFilter) return sExclusion;
    return "(" + sFilter + ") and (" + sExclusion + ")";
},

        // ================================================================
        // JOBSHEET PIPELINE – SERVER-SIDE PAGINATION
        //
        // Every page navigation fires TWO parallel server requests:
        //   1. $count=true                        → total matching records
        //   2. $skip={skip}&$top={perPage}         → current page data
        //
        // Full filter = (matchedEmpNos base filter) AND (user-selected filters)
        // ================================================================

        _loadJobsheetPage: async function (iPage) {
            if (this._jobsheetDirectMode) {
                return;
            }

            const sBaseFilter = this._jobsheetBaseFilter;
            if (!sBaseFilter) {
                return;
            }

            const oModel = this.getView().getModel();
            const iPerPage = parseInt(oModel.getProperty("/jobsheetPagination/itemsPerPage"), 10) || 5;
            const iSkip = (iPage - 1) * iPerPage;

            //  Build full filter: emp_no base + company-filtered extra conditions
            const sFinalFilter = this._buildJobsheetFinalFilterWithCompanyFilter(sBaseFilter);

          const sFinalFilterSafe = this._addInvalidStatusExclusion(sFinalFilter);
const sCountUrl = `${JS_API_URL}?$filter=${sFinalFilterSafe}&$count=true`;
const sDataUrl  = `${JS_API_URL}?$filter=${sFinalFilterSafe}&$orderby=jobs_no desc&$skip=${iSkip}&$top=${iPerPage}`;

            this._setBusy(true);
            try {
                const [countResp, dataResp] = await Promise.all([
                    fetch(sCountUrl, { method: "GET", headers: basicHeaders() })
                        .then(r => { if (!r.ok) throw new Error("JS Count Error: " + r.status); return r.json(); }),
                    fetch(sDataUrl, { method: "GET", headers: basicHeaders() })
                        .then(r => { if (!r.ok) throw new Error("JS Data Error: " + r.status); return r.json(); })
                ]);

                const iTotal = parseInt(countResp?.count || "0", 10);
                const iTotalPages = Math.ceil(iTotal / iPerPage) || 1;
                const aFormatted = (dataResp?.d?.results || []).map(item => this._formatJobsheetResult(item));

                oModel.setProperty("/paginatedJobsheetRecords", aFormatted);
                oModel.setProperty("/filteredJobsheetRecords", aFormatted);
                oModel.setProperty("/jobsheetPagination", {
                    currentPage: iPage,
                    itemsPerPage: iPerPage,
                    totalPages: iTotalPages,
                    totalItems: iTotal
                });

            } catch (err) {
                MessageBox.error("Failed to load jobsheets: " + err.message);
            } finally {
                this._setBusy(false);
            }
        },


       _buildAuthFilterString: function (authorizationData) {
    if (!authorizationData) return "";
    if (typeof authorizationData === "string") return authorizationData;
    if (!authorizationData.length) return "";
    if (this._userRole === "PAX_JS_DATA_ENTRY_OFFCIER") {
        const unique = Array.from(new Set(authorizationData.map(a => JSON.stringify(a))))
            .map(s => JSON.parse(s));
        return unique
            .map(({ Bukrs, Kostl }) => `(emp_cocode eq '${Bukrs}' and cc_code eq '${Kostl}')`)
            .join(" or ");
    }
    return authorizationData;
},

        

        _buildJobsheetFinalFilterWithCompanyFilter: function (sBase) {
            const aExtra = [];

            // ── Status filter ─────────────────────────────────────────────
           if (this._jobsheetStatusFilter && this._jobsheetStatusFilter !== "All") {

    const map = {
        "Draft": "Draft",
        "Pending": "Pending",
        "Approved": "Approved",
        "Returned": "Returned",
        "Reversal Approve": "Revapprove",
        "Reversed": "Reversed"
    };

    const statusValue = map[this._jobsheetStatusFilter] || this._jobsheetStatusFilter;

    aExtra.push(`status_js eq '${statusValue}'`);
}

            // ── Company filter ────────────────────────────────────────────
            //  IMPORTANT: If company is selected, add it to filter
            if (this._jobsheetCompanyFilter && this._jobsheetCompanyFilter !== "All") {
                aExtra.push(`emp_cocode eq '${this._jobsheetCompanyFilter}'`);
            }

           // ── Department filter (AUTH-based, company + dept together) ─────────────
if (this._jobsheetDepartmentFilter && this._jobsheetDepartmentFilter.length > 0) {

    const aDeptData = this.getView().getModel("department").getProperty("/results") || [];

    const aDeptFilters = this._jobsheetDepartmentFilter.map(kostl => {

        const deptObj = aDeptData.find(d => d.kostl === kostl);

        if (!deptObj) return null;

        return `(emp_cocode eq '${deptObj.bukrs}' and cc_code eq '${kostl}')`;
    }).filter(Boolean);

    if (aDeptFilters.length) {
        aExtra.push("(" + aDeptFilters.join(" or ") + ")");
    }
}

            // ── Date range filters ────────────────────────────────────────
            if (this._jobsheetDateFrom) {
                const df = this._jobsheetDateFrom;
                aExtra.push(`ts_date ge datetime'${df.getFullYear()}-${String(df.getMonth() + 1).padStart(2, "0")}-${String(df.getDate()).padStart(2, "0")}T00:00:00'`);
            }
            if (this._jobsheetDateTo) {
                const dt = this._jobsheetDateTo;
                aExtra.push(`ts_date le datetime'${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}T00:00:00'`);
            }

            // ── Search: server-side OR across all relevant JS fields ──────
            const sQuery = (this._jobsheetSearchQuery || "").trim().replace(/'/g, "''");
            if (sQuery) {
                const aJsSearchFields = [
                    "jobs_no", "emp_no", "emp_name", "emp_cocode", "proj_no",
                    "wbs_no", "network_no", "activity_no", "workorder_no",
                    "status_js", "sap_status"
                ];
                const sJsSearchClause = aJsSearchFields
                    .map(f => `substringof('${sQuery}',${f})`)
                    .join(" or ");
                aExtra.push(`(${sJsSearchClause})`);
            }

            //  FINAL: base filter AND all extra conditions
            if (!aExtra.length) return sBase;
            return `(${sBase}) and (${aExtra.join(" and ")})`;
        },

        // ================================================================
        // JOBSHEET – build the complete OData $filter string
        // ================================================================

        _buildJobsheetFinalFilter: function (sBase) {
    const aExtra = this._buildJobsheetExtraFilters();
    const sBuilt = aExtra.length ? `(${sBase}) and (${aExtra.join(" and ")})` : sBase;
    return this._addInvalidStatusExclusion(sBuilt);
},


        _buildJobsheetExtraFilters: function () {
            const aExtra = [];
            

            // ── Status filter ─────────────────────────────────────────────
           if (this._jobsheetStatusFilter && this._jobsheetStatusFilter !== "All") {

    const map = {
        "Draft": "Draft",
        "Pending": "Pending",
        "Approved": "Approved",
        "Returned": "Returned",
        "Reversal Approve": "REVAPPROVE",
        "Reversed": "Reversed"
    };

    const statusValue = map[this._jobsheetStatusFilter] || this._jobsheetStatusFilter;

    aExtra.push(`status_js eq '${statusValue}'`);
}

            // ── Company filter ────────────────────────────────────────────
            // ← UPDATED: This now properly checks the selected company filter
            if (this._jobsheetCompanyFilter && this._jobsheetCompanyFilter !== "All")
                aExtra.push(`emp_cocode eq '${this._jobsheetCompanyFilter}'`);

            // ── Date range filters ────────────────────────────────────────
            if (this._jobsheetDateFrom) {
                const df = this._jobsheetDateFrom;
                aExtra.push(`ts_date ge datetime'${df.getFullYear()}-${String(df.getMonth() + 1).padStart(2, "0")}-${String(df.getDate()).padStart(2, "0")}T00:00:00'`);
            }
            if (this._jobsheetDateTo) {
                const dt = this._jobsheetDateTo;
                aExtra.push(`ts_date le datetime'${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}T00:00:00'`);
            }

            // ── Search: server-side OR across all relevant JS fields ──────
            const sQuery = (this._jobsheetSearchQuery || "").trim().replace(/'/g, "''");
            if (sQuery) {
                const aJsSearchFields = [
                    "jobs_no",       // jobsheetId
                    "emp_no",        // employeeNo
                    "emp_name",      // employeeName
                    "emp_cocode",    // companyCode
                    "proj_no",       // projectNo
                    "wbs_no",        // wbs_no
                    "network_no",    // networkNo
                    "activity_no",   // activity_no
                    "workorder_no",  // workorder_no
                    "status_js",     // status
                    "sap_status"     // sapStatus
                ];
                const sJsSearchClause = aJsSearchFields
                    .map(f => `substringof('${sQuery}',${f})`)
                    .join(" or ");
                aExtra.push(`(${sJsSearchClause})`);
            }

            return aExtra;
        },

        // ================================================================
        // TILE COUNTS – 4 parallel $count calls using matchedEmpNos filter
        // ================================================================

        _updateTileCountsFromServer: async function () {
            const sBase = this._jobsheetBaseFilter;
            if (!sBase) {
                this.getView().getModel("tiles").setData({ pendingApprovals: 0, approved: 0, rejected: 0, pendingSubmission: 0 });
                return;
            }

            const statusMap = [
                { key: "pendingApprovals", filter: "Pending" },
                { key: "approved", filter: "Approved" },
                { key: "rejected", filter: "Returned" },
                { key: "pendingSubmission", filter: "Draft" }
            ];

            try {
                //  Build company filter condition if selected
                let sCompanyFilter = "";
                if (this._jobsheetCompanyFilter && this._jobsheetCompanyFilter !== "All") {
                    sCompanyFilter = ` and (emp_cocode eq '${this._jobsheetCompanyFilter}')`;
                }

                const counts = await Promise.all(
    statusMap.map(s => {
        const sTileFilter = this._addInvalidStatusExclusion(
            `(${sBase}) and ((status_js eq '${s.filter}') or (status_js eq '${s.filter.toUpperCase()}'))${sCompanyFilter}`
        );
        return fetch(`${JS_API_URL}?$filter=${sTileFilter}&$count=true`,
            { method: "GET", headers: basicHeaders() })
            .then(r => r.json())
            .then(d => parseInt(d?.count || "0", 10))
            .catch(() => 0);
    })
);

                const oTiles = {};
                statusMap.forEach((s, i) => { oTiles[s.key] = counts[i]; });
                this.getView().getModel("tiles").setData(oTiles);

            } catch (err) {
                console.error(" [TILES]", err);
            }
        },

        // ================================================================
        // JOBSHEET – format one raw API row
        // ================================================================

        _formatJobsheetResult: function (item) {
            const statusRaw = item.status_js || "";
const status = statusRaw.toUpperCase();
            return {
                jobsheetId: item.jobs_no || "",
                sapStatus: item.sap_status || "",
                timesheetId: "",
                employeeNo: item.emp_no || "",
                employeeName: item.emp_name || "",
                dept_code: item.dept_code || "",
                companyCode: item.emp_cocode || "",
                date: item.js_date
                    ? new Date(parseInt(item.js_date.match(/\d+/)[0])).toISOString().slice(0, 10).split("-").reverse().join("-")
                    : "",
                timeFrom: item.timefrom || "",
                timeTo: item.timeto || "",
                duration: this._moveMinusToFront(item.duration_hrs || ""),
                projectNo: item.proj_no || "",
                wbs_no: item.wbs_no || "",
                networkNo: item.network_no || "",
                activity_no: item.activity_no || "",
                workorder_no: item.workorder_no || "",
                status:
    status === "DRAFT" ? "Draft" :
    status === "PENDING" ? "Pending" :
    status === "APPROVED" ? "Approved" :
    status === "RETURNED" ? "Returned" :
    status === "REVAPPROVE" ? "Reversal Approve" :
    status === "Reversed" ? "Reversed" :
    statusRaw,
                ot1_0: Number(item.ot1_0) || 0,
                ot1_5: Number(item.ot1_5) || 0,
                ot2_0: Number(item.ot2_0) || 0,
                ot3_0: Number(item.ot3_0) || 0,
                ot4_0: Number(item.ot4_0) || 0,
                otHoursNoOt: Number(item.ot_hrs_non_ot) || 0,
                approvedBy: item.approver_name || "",
                approverEmail: item.approver || "",
                documentNo: item.sap_doc || "",
                approvedDate: item.approved_date
                    ? new Date(Number(item.approved_date.replace(/\D/g, ""))).toLocaleDateString("en-GB").replace(/\//g, "-")
                    : "",
                reason: item.reason || "",
                workflowid: item.workflowid || "",
                poNumber: item.po_number || "",
                ts_date: item.ts_date || "",
                work_th_break: item.work_th_break || ""
            };
        },

        // ================================================================
        // JOBSHEET – pagination events (each fires a fresh server request)
        // ================================================================

        onItemsPerPageChange: function (oEvent) {
            var iPerPage = parseInt(oEvent.getParameter("selectedItem").getKey(), 10);
            this.getView().getModel().setProperty("/jobsheetPagination/itemsPerPage", iPerPage);
            this._jobsheetDirectMode = false;
            this._loadJobsheetPage(1);
        },

        onFirstPage: function () {
            this._jobsheetDirectMode = false;
            this._loadJobsheetPage(1);
        },

        onPreviousPage: function () {
            var iCur = this.getView().getModel().getProperty("/jobsheetPagination/currentPage");
            if (iCur > 1) {
                this._jobsheetDirectMode = false;
                this._loadJobsheetPage(iCur - 1);
            }
        },

        onNextPage: function () {
            var oModel = this.getView().getModel();
            var iCur = oModel.getProperty("/jobsheetPagination/currentPage");
            var iTotal = oModel.getProperty("/jobsheetPagination/totalPages");
            if (iCur < iTotal) {
                this._jobsheetDirectMode = false;
                this._loadJobsheetPage(iCur + 1);
            }
        },

        onLastPage: function () {
            this._jobsheetDirectMode = false;
            this._loadJobsheetPage(this.getView().getModel().getProperty("/jobsheetPagination/totalPages"));
        },

        onPageNumberChange: function (oEvent) {
            var iNew = parseInt(oEvent.getParameter("value"), 10);
            var iTotal = this.getView().getModel().getProperty("/jobsheetPagination/totalPages");
            if (isNaN(iNew) || iNew < 1) iNew = 1; else if (iNew > iTotal) iNew = iTotal;
            this._jobsheetDirectMode = false;
            this._loadJobsheetPage(iNew);
        },

        // ================================================================
        // JOBSHEET – search / filter events
        // ALL filter state is read ONLY when user clicks "Apply Filter".
        // No liveChange / search / change events fire from filter fields.
        // ================================================================

        // No-op stub kept so any old XML binding doesn't crash
        onJobsheetSearch: function () { },

        onJobsheetStatusFilterChange: function () { },

       onJobsheetApplyFilter: function () {
    this._jobsheetStatusFilter = this.byId("uid_jobsheet_status_filter")?.getSelectedKey() || "All";
    this._jobsheetDateFrom = this.byId("uid_jobsheet_date_from")?.getDateValue() || null;
    this._jobsheetDateTo = this.byId("uid_jobsheet_date_to")?.getDateValue() || null;
    this._jobsheetCompanyFilter = this.byId("uid_jobsheet_company_filter")?.getSelectedKey() || "All";
    this._jobsheetSearchQuery = (this.byId("uid_search_jobsheet")?.getValue() || "").trim();
    this._jobsheetDepartmentFilter =
    this.byId("uid_jobsheet_dept_filter")?.getSelectedKeys() || [];

    this._jobsheetDirectMode = false;

    
    this.getView().getModel().setProperty("/jobsheetPagination/currentPage", 1);

    Promise.all([
        this._loadJobsheetPage(1),
        this._updateTileCountsFromServer()
    ]);

    MessageToast.show("Jobsheet filters applied");
},

        onJobsheetClearFilter: function () {
            ["uid_jobsheet_status_filter", "uid_jobsheet_company_filter"].forEach(id => {
                if (this.byId(id)) this.byId(id).setSelectedKey("All");
            });
            ["uid_jobsheet_date_from", "uid_jobsheet_date_to", "uid_search_jobsheet"].forEach(id => {
                if (this.byId(id)) this.byId(id).setValue("");
            });

            this._jobsheetStatusFilter = "All";
            this._jobsheetDateFrom = null;
            this._jobsheetDateTo = null;
            this._jobsheetCompanyFilter = "All";
            this._jobsheetSearchQuery = "";  
            if (this.byId("uid_jobsheet_dept_filter")) {
    this.byId("uid_jobsheet_dept_filter").setSelectedKeys([]);
}

this._jobsheetDepartmentFilter = []; 
            this._jobsheetDirectMode = false;

            Promise.all([this._loadJobsheetPage(1), this._updateTileCountsFromServer()]);
            MessageToast.show("Jobsheet filters cleared");
        },

        onJobsheetCompanyChange: function () {
    var sSelectedCompany = this.byId("uid_jobsheet_company_filter")?.getSelectedKey() || "All";

    var aAuth = this._fullAuthorizationData || [];

    if (sSelectedCompany !== "All") {
        aAuth = aAuth.filter(a => a.Bukrs === sSelectedCompany);
    }

    
    this._buildDepartmentsFromAuth(aAuth);

    // Clear dept selection
    if (this.byId("uid_jobsheet_dept_filter")) {
        this.byId("uid_jobsheet_dept_filter").setSelectedKeys([]);
    }

    this._jobsheetDepartmentFilter = [];
},

        // Legacy no-op stubs
        _applyJobsheetSearchAndPagination: function () {
            this._jobsheetDirectMode = false;
            this._loadJobsheetPage(this.getView().getModel().getProperty("/jobsheetPagination/currentPage") || 1);
        },
        _applyJobsheetFiltersAndPaginate: function (iPage) {
            this._jobsheetDirectMode = false;
            this._loadJobsheetPage(iPage || 1);
        },

        // ================================================================
        // TILE PRESS – filter jobsheet table by status and reload
        // ================================================================

        onTilePressPendingApprovals: function () { this._filterJobsheetByStatus("Pending"); },
        onTilePressApproved: function () { this._filterJobsheetByStatus("Approved"); },
        onTilePressRejected: function () { this._filterJobsheetByStatus("Returned"); },
        onTilePressPendingSubmission: function () {
            this._filterJobsheetByStatus("Draft");
            if (this.byId("uid_jobsheet_status_filter")) this.byId("uid_jobsheet_status_filter").setSelectedKey("Draft");
        },

        _filterJobsheetByStatus: function (sStatus) {
            this._jobsheetStatusFilter = sStatus;
            this._jobsheetDirectMode = false;
            if (this.byId("uid_jobsheet_status_filter")) this.byId("uid_jobsheet_status_filter").setSelectedKey(sStatus);
            this._loadJobsheetPage(1);
            this._setJobsheetHeaderButtonsEnabled(false);
            var oTs = this.byId("uid_table_timesheet");
            if (oTs) oTs.removeSelections();
            this._setTimesheetBulkSubmitEnabled(false);
        },

        // ================================================================
        // FORMATTERS
        // ================================================================

        formatPendingValueColor: function (v) { var n = Number(v) || 0; return n === 0 ? "Neutral" : n < 5 ? "Critical" : "Error"; },
        formatPendingIndicator: function (v) { return Number(v) > 0 ? "Up" : "None"; },
        formatStatusState: function (s) {
            if (!s) return "None"; s = s.toLowerCase();
            if (s === "approved" || s === "completed") return "Success";
            if (s === "pending") return "Information";
            if (s === "returned" || s === "withdrawn" || s === "reversal approve") return "Warning";
            if (s === "reversed") return "Success";
            return "None";
        },
        formatOTState: function (v) { return Number(v) > 0 ? "Warning" : "None"; },
        formatJobsheetState: function (s) {
            if (!s) return "None"; s = s.toLowerCase();
            if (s === "approved" || s === "completed") return "Success";
            if (s === "pending") return "Information";
            if (s === "withdrawn" || s === "returned") return "Error";
            if (s === "reversal approve") return "Warning";
            if (s === "reversed") return "Success";
            return "None";
        },
        formatProjectFieldsVisible: function (v) { return Number(v) === 0; },
        formatWorkOrderFieldsVisible: function (v) { return Number(v) === 1; },

        // ================================================================
        // LEGACY filter wrappers
        // ================================================================

        onApplyFilter: function () {
            var sCompany = this.byId("uid_filter_company")?.getSelectedKey() || "All";
            if (sCompany !== "All") this._jobsheetCompanyFilter = sCompany;
            this._jobsheetDirectMode = false;
            this._loadJobsheetPage(1);
            this._setJobsheetHeaderButtonsEnabled(false);
        },

        onClearFilter: function () {
            ["uid_filter_dateFrom", "uid_filter_dateTo", "uid_filter_employeeSearch"].forEach(id => { if (this.byId(id)) this.byId(id).setValue(""); });
            ["uid_filter_status", "uid_filter_company", "uid_filter_department", "uid_filter_shift", "uid_filter_ot"].forEach(id => { if (this.byId(id)) this.byId(id).setSelectedKey("All"); });
            this.onTimesheetClearFilter();
            if (this.byId("uid_search_jobsheet")) this.byId("uid_search_jobsheet").setValue("");
            this._jobsheetSearchQuery = "";
            if (this.byId("uid_jobsheet_status_filter")) this.byId("uid_jobsheet_status_filter").setSelectedKey("All");
            this._jobsheetStatusFilter = "All";
            this._jobsheetCompanyFilter = "All";
            this._jobsheetDirectMode = false;
            this._loadJobsheetPage(1);
            this._setJobsheetHeaderButtonsEnabled(false);
        },

        // ================================================================
        // TIMESHEET ROW PRESS / SELECTION
        // ================================================================

        onTimesheetRowPress: function (oEvent) {
            var oListItem = oEvent.getParameter("listItem") || oEvent.getSource();
            if (!oListItem) return;
            var oCtx = oListItem.getBindingContext();
            if (!oCtx) return;
            var oTs = oCtx.getObject();
            if (!oTs?.employeeNo || !oTs?.clockDate) return;
            var sODataDt = this._convertDDMMYYYYToODataDateTime(oTs.clockDate);
            const sDirectFilter = this._addInvalidStatusExclusion(`emp_no eq '${oTs.employeeNo}' and ts_date eq ${sODataDt}`);
this._loadJobsheetDirect(oTs, `${JS_API_URL}?$filter=${sDirectFilter}&$orderby=jobs_no desc`);
        },

        onTimesheetSelectionChange: function (oEvent) {
            var oTable = oEvent.getSource();
            var aSelected = oTable.getSelectedItems();
            var bHas = aSelected?.length > 0;
            this.getView().getModel().setProperty("/ui/hasTimesheetSelection", bHas);
            this._setTimesheetBulkSubmitEnabled(bHas);

            if (aSelected?.length === 1) {
                var oTs = this.getView().getModel().getProperty(aSelected[0].getBindingContext().getPath());
                if (oTs?.employeeNo && oTs?.clockDate) {
                    var sODataDt = this._convertDDMMYYYYToODataDateTime(oTs.clockDate);
                    const sDirectFilter = this._addInvalidStatusExclusion(`emp_no eq '${oTs.employeeNo}' and ts_date eq ${sODataDt}`);
this._loadJobsheetDirect(oTs, `${JS_API_URL}?$filter=${sDirectFilter}&$orderby=jobs_no desc`);
                }
            } else if (!bHas) {
                this.getView().getModel().setProperty("/ui/selectedTimesheetId", null);
                this._jobsheetDirectMode = false;
                this._loadJobsheetPage(this.getView().getModel().getProperty("/jobsheetPagination/currentPage") || 1);
                this._setJobsheetHeaderButtonsEnabled(false);
            }
        },

        // Direct single-employee load (row press / single selection) – bypasses server-side pagination
        _loadJobsheetDirect: async function (timesheetData, url) {
            this._setBusy(true);
            this._jobsheetDirectMode = true;
            try {
                const res = await fetch(url, { method: "GET", headers: basicHeaders() });
                if (!res.ok) throw new Error("API Error: " + res.status);
                const data = await res.json();

                const aFormatted = (data?.d?.results || [])
                    .map(item => { const r = this._formatJobsheetResult(item); r.timesheetId = timesheetData?.timesheetId || ""; return r; })
                    .sort((a, b) => a.jobsheetId < b.jobsheetId ? 1 : -1);

                const oModel = this.getView().getModel();
                const iPerPage = oModel.getProperty("/jobsheetPagination/itemsPerPage") || 5;
                const iTotalPgs = Math.ceil(aFormatted.length / iPerPage) || 1;

                oModel.setProperty("/paginatedJobsheetRecords", aFormatted.slice(0, iPerPage));
                oModel.setProperty("/filteredJobsheetRecords", aFormatted);
                oModel.setProperty("/jobsheetPagination", { currentPage: 1, itemsPerPage: iPerPage, totalPages: iTotalPgs, totalItems: aFormatted.length });
                oModel.setProperty("/ui/selectedTimesheetId", timesheetData?.timesheetId || null);

                const oJobsTable = this.byId("uid_table_jobsheet");
                if (oJobsTable) oJobsTable.removeSelections();
                this._setJobsheetHeaderButtonsEnabled(false);

            } catch (err) {
                MessageBox.error("Failed to load jobsheets. Please try again.");
                this._jobsheetDirectMode = false;
            } finally { this._setBusy(false); }
        },

        // Legacy entry-point – routes to the correct method
        _loadDummyJobsheets_originalStore: async function (timesheetData, url, empNoList) {
            if (empNoList?.length && !url.includes("ts_date")) {
                // Re-trigger pipeline with new emp list
                this._matchedEmpNos = empNoList;
                this._jobsheetBaseFilter = this._buildEmpNoBaseFilter(empNoList);
                this._jobsheetDirectMode = false;
                await Promise.all([this._loadJobsheetPage(1), this._updateTileCountsFromServer()]);
            } else {
                await this._loadJobsheetDirect(timesheetData, url);
            }
        },

        onJobsheetSelectionChange: function (oEvent) {
            var bHas = oEvent.getSource().getSelectedItems().length > 0;
            this.getView().getModel().setProperty("/ui/hasJobsheetSelection", bHas);
            this._setJobsheetHeaderButtonsEnabled(bHas);
        },

        _setJobsheetHeaderButtonsEnabled: function (bEnabled) {
            ["uid_btn_withdraw", "uid_btn_submit", "uid_btn_delete", "uid_btn_reverse"].forEach(id => {
                var b = this.byId(id); if (b) b.setEnabled(!!bEnabled);
            });
            this.getView().getModel().setProperty("/ui/hasJobsheetSelection", !!bEnabled);
        },

        _setTimesheetBulkSubmitEnabled: function (bEnabled) {
            var b = this.byId("uid_btn_bulkSubmit");
            if (b) b.setEnabled(!!bEnabled);
            this.getView().getModel().setProperty("/ui/hasTimesheetSelection", !!bEnabled);
        },

        // ================================================================
        // JOBSHEET ACTIONS
        // ================================================================

        onWithdrawJobsheet: function () { this._handleWithdrawJobsheet(); },
        _handleWithdrawJobsheet: function () {
            const oTable = this.byId("uid_table_jobsheet");
            const aSelected = oTable.getSelectedItems();
            if (!aSelected?.length) { MessageToast.show("Please select at least one jobsheet"); return; }
            const aNon = [];
            const bOk = aSelected.every(item => {
                const s = item.getBindingContext().getProperty("status");
                if (s !== "Pending") { aNon.push({ jobsheetId: item.getBindingContext().getProperty("jobsheetId"), status: s }); return false; }
                return true;
            });
            if (!bOk) { MessageBox.error("Withdraw allowed only for Pending jobsheets.\n\n" + aNon.map(i => `• ${i.jobsheetId} (${i.status})`).join("\n")); return; }
            MessageBox.confirm(`Withdraw ${aSelected.length} jobsheet(s)?`, {
                title: "Confirm Withdraw", actions: [MessageBox.Action.OK, MessageBox.Action.CANCEL], emphasizedAction: MessageBox.Action.OK,
                onClose: async a => { if (a !== MessageBox.Action.OK) return; await this._processApprovalFlow("WITHDRAW", "", aSelected); }
            });
        },

        _processApprovalFlow: async function (sMode, sRemark, aSelected) {
            this._setBusy(true);
            try {
                for (const item of aSelected) {
                    const sWfId = item.getBindingContext().getProperty("workflowid");
                    if (!sWfId) continue;
                    await this._completeTask(sWfId, this._buildWithdrawPayload(await this._loadContext(sWfId), sRemark));
                }
                MessageBox.success(`${aSelected.length} jobsheet(s) withdrawn successfully`);

                setTimeout(() => {
    this.refreshKPIs();
}, 3500);
            } catch (err) { console.error(err); MessageBox.error("Operation failed. Please try again."); }
            finally { this._setBusy(false); }
        },

        _buildWithdrawPayload: function (d, remark) {
            return {
                status: "COMPLETED", decision: "submit", context: {
                    employeeNumber: d.employeeNumber, employeeName: d.employeeName, date: d.date, day: d.day,
                    departmentCode: d.departmentCode, departmentName: d.departmentName, companyCode: d.companyCode,
                    publicHoliday: d.publicHoliday || "", jobsheetNumber: d.jobsheetID || d.jobsheetNumber,
                    timeFrom: d.timeFrom, timeTo: d.timeTo, duration: String(d.duration), assignmentType: d.assignmentType,
                    projectNo: d.projectNo, wBSNo: d.wBSNo, networkNo: d.networkNo, activityNo: d.activityNo,
                    requestorRole: this._userRole || sessionStorage.getItem("role") || "",
                    requestorEmail: this._userEmail || sessionStorage.getItem("email") || "",
                    jobsheetApproveRequest: "2", commentsFromApprover: "", approvedDate: this._getODataNow(),
                    status_1: "Draft", tsDate: d.tsDate, workOrderNo: d.workOrderNo || d.workorder_no || "",
                    poNumber: d.ponumber || "", PoNumber: d.ponumber || "",
                    workflowLogs: [...(d.workflowLogs || []), { comment: "", date_1: new Date().toISOString(), status_2: "Draft", email: this._userEmail || sessionStorage.getItem("email") || "" }]
                }
            };
        },

        onSubmitJobsheet: function () { this._handleSubmitJobsheet(); },
        _handleSubmitJobsheet: function () {
            const oTable = this.byId("uid_table_jobsheet");
            const aSelected = oTable.getSelectedItems();
            if (!aSelected?.length) { MessageToast.show("Please select at least one jobsheet"); return; }
            const aNon = [];
            const bOk = aSelected.every(item => {
                const s = item.getBindingContext().getProperty("status");
                if (s !== "Draft" && s !== "Returned") { aNon.push({ jobsheetId: item.getBindingContext().getProperty("jobsheetId"), status: s }); return false; }
                return true;
            });
            if (!bOk) { MessageBox.error("Submit allowed only for Draft/Returned.\n\n" + aNon.map(i => `• ${i.jobsheetId} (${i.status})`).join("\n")); return; }
            MessageBox.confirm(`Submit ${aSelected.length} jobsheet(s)?`, {
                title: "Confirm Submit", actions: [MessageBox.Action.OK, MessageBox.Action.CANCEL], emphasizedAction: MessageBox.Action.OK,
                onClose: async a => { if (a !== MessageBox.Action.OK) return; await this._processSubmitApprovalFlow("SUBMIT", "", aSelected); }
            });
        },

        _processSubmitApprovalFlow: async function (sMode, sRemark, aSelected) {
            this._setBusy(true);
            try {
                for (const item of aSelected) {
                    const sWfId = item.getBindingContext().getProperty("workflowid");
                    if (!sWfId) continue;
                    await this._completeTask(sWfId, this._buildSubmitPayload(await this._loadContext(sWfId), sRemark));
                }
                MessageBox.success(`${aSelected.length} jobsheet(s) submitted successfully`);
                Promise.all([this._loadJobsheetPage(1), this._updateTileCountsFromServer()]);
            } catch (err) { console.error(err); MessageBox.error("Submit failed. Please try again."); }
            finally { this._setBusy(false); }
        },

        _buildSubmitPayload: function (d, remark) {
            return {
                status: "COMPLETED", decision: "submit", context: {
                    employeeNumber: d.employeeNumber, employeeName: d.employeeName, date: d.date, tsDate: d.tsDate,
                    day: d.day, departmentCode: d.departmentCode, departmentName: d.departmentName, companyCode: d.companyCode,
                    publicHoliday: d.publicHoliday || "", jobsheetNumber: d.jobsheetID || d.jobsheetNumber,
                    timeFrom: d.timeFrom, timeTo: d.timeTo, duration: String(d.duration), assignmentType: d.assignmentType,
                    projectNo: d.projectNo, wBSNo: d.wBSNo, networkNo: d.networkNo, activityNo: d.activityNo,
                    requestorRole: this._userRole || sessionStorage.getItem("role") || "",
                    requestorEmail: this._userEmail || sessionStorage.getItem("email") || "",
                    jobsheetApproveRequest: "2", commentsFromApprover: "", approvedDate: this._getODataNow(), status_1: "Pending",
                    workflowLogs: [...(d.workflowLogs || []), { comment: "", date_1: new Date().toISOString(), status_2: "Pending", email: this._userEmail || sessionStorage.getItem("email") || "" }]
                }
            };
        },

        onReversePosting: function () { this._handleReversePostingJobsheet(); },
        _handleReversePostingJobsheet: async function () {
            const oTable = this.byId("uid_table_jobsheet");
            const aSelected = oTable.getSelectedItems();
            if (!aSelected?.length) { MessageToast.show("Please select at least one jobsheet"); return; }

            const aNon = [];
            const bOk = aSelected.every(item => {
                const s = item.getBindingContext().getProperty("status");
                if (s !== "Approved") {
                    aNon.push({ jobsheetId: item.getBindingContext().getProperty("jobsheetId"), status: s });
                    return false;
                }
                return true;
            });
            if (!bOk) {
                MessageBox.error("Reverse Posting allowed only for Approved.\n\n" + aNon.map(i => `• ${i.jobsheetId} (${i.status})`).join("\n"));
                return;
            }

            // ── Check if any selected jobsheet already has a reversal in progress ──
            this._setBusy(true);
            try {
                const aAlreadyReversed = [];

                for (const item of aSelected) {
                    const jobsheetNo = item.getBindingContext().getProperty("jobsheetId"); // jobs_no

                    // Call API to check if this jobsheet No appears in any other jobsheet's reason column
                    const sCheckUrl = `${JS_API_URL}?$filter=substringof('${jobsheetNo}',reason)`;
                    const res = await fetch(sCheckUrl, { method: "GET", headers: basicHeaders() });
                    if (!res.ok) throw new Error("Check API Error: " + res.status);
                    const data = await res.json();
                    const results = data?.d?.results || [];

                    if (results.length > 0) {
                        // Found existing reversal jobsheet(s) for this jobsheetNo
                        aAlreadyReversed.push({
                            jobsheetId: jobsheetNo,
                            reversalIds: results.map(r => r.jobs_no).join(", ")
                        });
                    }
                }

                this._setBusy(false);

                if (aAlreadyReversed.length > 0) {
                    const sMsg = aAlreadyReversed
                        .map(i => `• ${i.jobsheetId} → already reversed by: ${i.reversalIds}`)
                        .join("\n");
                    MessageBox.error("Reverse Posting not allowed. The following jobsheet(s) already have a reversal:\n\n" + sMsg);
                    return;
                }

                // ── All clear – proceed with confirmation ──────────────────────────
                MessageBox.confirm(`Reverse ${aSelected.length} approved jobsheet(s)?\n\nThis creates a reversal workflow.`, {
                    title: "Confirm Reverse Posting",
                    actions: [MessageBox.Action.OK, MessageBox.Action.CANCEL],
                    emphasizedAction: MessageBox.Action.OK,
                    onClose: async a => {
                        if (a !== MessageBox.Action.OK) return;
                        await this._processReversePostingFlow(aSelected);
                    }
                });

            } catch (err) {
                this._setBusy(false);
                MessageBox.error("Failed to validate reversal status: " + err.message);
            }
        },

        _processReversePostingFlow: async function (aSelected) {
            this._setBusy(true);
            try {
                const token = await this._getAccessToken();
                for (const item of aSelected) {
                    const sWfId = item.getBindingContext().getProperty("workflowid");
                    if (!sWfId) continue;
                    const ctx = await this._loadReversePostingContext(sWfId);
                    ctx.jobsheetNumber = await this._generateJobsheetNoFromBackend(ctx.employeeNumber, ctx.companyCode);
                    const wf = await this._createWorkflowInstance(token, this._buildReversePostingCreatePayload(ctx));
                    const taskId = await this._waitForTaskCreation(token, wf.id);
                    await this._patchTask(token, taskId, this._buildReversePostingSubmitPayload(ctx));
                }
                MessageBox.success(`${aSelected.length} jobsheet(s) sent for reversal posting`);

                setTimeout(() => {
    this.refreshKPIs();
}, 3500);
            } catch (err) { console.error(err); MessageBox.error(`Reverse posting failed: ${err.message || "Please try again."}`); }
            finally { this._setBusy(false); }
        },

        _loadReversePostingContext: async function (instanceId) {
            const token = await this._getAccessToken();
            const res = await fetch(`${WF_BASE}/workflow-instances/${instanceId}/context`, { method: "GET", headers: { Authorization: "Bearer " + token, Accept: "application/json" } });
            if (!res.ok) throw new Error("Failed to load workflow context");
            const ctx = await res.json();
            if (ctx.form_approvalOfJobsheet_2) return Object.assign({}, ctx.form_approvalOfJobsheet_2);
            if (ctx.form_jobsheet_1) return Object.assign({}, ctx.form_jobsheet_1);
            throw new Error("Workflow context missing required form data");
        },

        _generateJobsheetNoFromBackend: async function (empNo, empCompanyCode) {
            const res = await fetch(BASE_URL + API.GENERATE_JOBSHEET_NO, {
                method: "POST",
                headers: { "Authorization": "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS), "Content-Type": "application/json", "Accept": "application/json" },
                body: JSON.stringify({ Empno: empNo, EmpCocode: empCompanyCode })
            });
            if (!res.ok) throw new Error("Failed to generate Jobsheet Number");
            const data = await res.json();
            if (!data?.JsNum) throw new Error("Invalid Jobsheet Number response");
            return data.JsNum;
        },

        _buildReversePostingCreatePayload: function (d) {
            return {
                definitionId: WF_DEFINITION_ID, context: {
                    jobsheetinputs: {
                        JobSheetID: d.jobsheetNumber || d.jobsheetID, EmployeeName: d.employeeName, EmployeeNumber: d.employeeNumber,
                        Date: d.date, TS_DATE: d.timesheetDate, Days: d.day || "", TimeFrom: d.timeFrom, TimeTo: d.timeTo,
                        Duration: String(-Number(d.duration)), AssignmentType: d.assignmentType, ProjectNo: d.projectNo || "",
                        WBSNo: d.wBSNo || "", NetworkNo: d.networkNo || "", ActivityNo: d.activityNo || "", WorkOrderNo: d.workOrderNo || "",
                        CompanyCode: d.companyCode || "", CompanyName: d.companyName || "", DepartmentCode: d.departmentCode || "",
                        DeptName: d.departmentName || "", PublicHoliday: d.publicHoliday || "", Ph: d.ph || "",
                        Status: "REVAPPROVE", SAPStatus: "", JobSheetRequest: "1",
                        RequestorRole: this._userRole || sessionStorage.getItem("role") || "",
                        RequestorEmail: this._userEmail || sessionStorage.getItem("email") || ""
                    }
                }
            };
        },

        _createWorkflowInstance: async function (token, payload) {
            const res = await fetch(`${WF_BASE}/workflow-instances`, {
                method: "POST", headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(payload)
            });
            if (!res.ok) throw new Error(`Workflow creation failed: ${res.status} - ${await res.text()}`);
            return await res.json();
        },

        _waitForTaskCreation: async function (token, wfId, maxRetries = 10, delayMs = 1000) {
            for (let i = 0; i < maxRetries; i++) {
                const id = await this._getLastTaskId(token, wfId);
                if (id) return id;
                await new Promise(r => setTimeout(r, delayMs));
            }
            throw new Error("Task creation timeout");
        },

        _getLastTaskId: async function (token, wfId) {
            const res = await fetch(`${WF_BASE}/task-instances?workflowInstanceId=${encodeURIComponent(wfId)}`, { method: "GET", headers: { "Authorization": "Bearer " + token, "Accept": "application/json" } });
            if (!res.ok) throw new Error("Failed to fetch task instances");
            const data = await res.json();
            return Array.isArray(data) && data.length ? data[data.length - 1].id : null;
        },

        _patchTask: async function (token, taskId, payload) {
            const res = await fetch(`${WF_BASE}/task-instances/${encodeURIComponent(taskId)}`, {
                method: "PATCH", headers: { "Authorization": "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(payload)
            });
            if (!res.ok) throw new Error(`Task patch failed: ${res.status} - ${await res.text()}`);
            const ct = res.headers.get("content-type");
            if (ct?.includes("application/json")) { try { return await res.json(); } catch (e) { return { success: true }; } }
            return { success: true };
        },

        _buildReversePostingSubmitPayload: function (d) {
            return {
                status: "COMPLETED", decision: "submit", context: {
                    employeeNumber: d.employeeNumber, employeeName: d.employeeName, date: d.date, tsDate: d.timesheetDate,
                    day: d.day || "", departmentCode: d.departmentCode || "", departmentName: d.departmentName || "",
                    companyCode: d.companyCode || "", companyName: d.companyName || "", publicHoliday: d.publicHoliday || "",
                    jobsheetNumber: d.jobsheetNumber || d.jobsheetID, status: "REVAPPROVE",
                    timeFrom: d.timeFrom, timeTo: d.timeTo, duration: String(-Number(d.duration)), assignmentType: d.assignmentType,
                    projectNo: d.projectNo || "", wBSNo: d.wBSNo || "", networkNo: d.networkNo || "", activityNo: d.activityNo || "", workOrderNo: d.workOrderNo || "",
                    requestorRole: this._userRole || sessionStorage.getItem("role") || "",
                    requestorEmail: this._userEmail || sessionStorage.getItem("email") || "",
                    jobsheetRequest: "2",
                    workflowLogs: [{ comment: "", date_1: new Date().toISOString(), status_2: "Reversal Approve", email: this._userEmail || sessionStorage.getItem("email") || "" }]
                }
            };
        },

        _loadContext: async function (instanceId) {
            const token = await this._getAccessToken();
            const res = await fetch(`${WF_BASE}/workflow-instances/${instanceId}/context`, { method: "GET", headers: { Authorization: "Bearer " + token, Accept: "application/json" } });
            if (!res.ok) throw new Error("Failed to load workflow context");
            const ctx = await res.json();
            if (!ctx.form_jobsheet_1) throw new Error("form_jobsheet_1 missing in context");
            return Object.assign({}, ctx.form_jobsheet_1);
        },

        _completeTask: async function (workflowInstanceId, payload) {
            const token = await this._getAccessToken();
            const list = await fetch(`${WF_BASE}/task-instances?workflowInstanceId=${workflowInstanceId}`, { headers: { Authorization: "Bearer " + token } }).then(r => r.json());
            if (!list.length) throw new Error("No task found for workflow");
            const taskId = list[list.length - 1].id;
            const res = await fetch(`${WF_BASE}/task-instances/${taskId}`, {
                method: "PATCH", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: JSON.stringify(payload)
            });
            if (!res.ok) throw new Error("Failed to complete task");
        },

        _getAccessToken: async function () {
            const res = await fetch(TOKEN_URL, {
                method: "POST",
                headers: { Authorization: "Basic " + btoa(CLIENT_ID + ":" + CLIENT_SECRET), "Content-Type": "application/x-www-form-urlencoded" },
                body: "grant_type=client_credentials"
            });
            if (!res.ok) throw new Error("Token fetch failed");
            return (await res.json()).access_token;
        },

        _getODataNow: function () { return "/Date(" + Date.now() + ")/"; },

        // ================================================================
        // DELETE
        // ================================================================

        onDeleteJobsheet: function () {
            var oTable = this.byId("uid_table_jobsheet");
            if (!oTable) return MessageToast.show("Jobsheet table not found");
            var aSelected = oTable.getSelectedItems();
            if (!aSelected?.length) return MessageToast.show("Select jobsheets to delete");
            var that = this;
            MessageBox.confirm("Delete selected jobsheets? This cannot be undone.", {
                onClose: function (sAction) {
                    if (sAction !== MessageBox.Action.OK) return;
                    MessageToast.show(aSelected.length + " jobsheets deleted");
                    oTable.removeSelections();
                    that._setJobsheetHeaderButtonsEnabled(false);
                    var iCur = that.getView().getModel().getProperty("/jobsheetPagination/currentPage");
                    Promise.all([that._loadJobsheetPage(iCur), that._updateTileCountsFromServer()]);
                }
            });
        },

        // ================================================================
        // CREATE / EDIT / VIEW
        // ================================================================

        onCreateJobsheet: function (oEvent) {
            var oCtx = oEvent.getSource().getBindingContext();
            if (!oCtx) { MessageToast.show("No timesheet context"); return; }
            var oTs = oCtx.getObject();
            if (!oTs?.timesheetId) return;
            sessionStorage.setItem("timesheetData", JSON.stringify(oTs));
            this.getOwnerComponent().getRouter().navTo("CreateJobsheet");
        },

        onJobsheetEdit: function (oEvent) {
            var oRowData = oEvent.getSource().getBindingContext().getObject();

            if (!oRowData || !oRowData.employeeNo || !oRowData.ts_date) {
                MessageToast.show("Invalid jobsheet data");
                return;
            }

            // Convert SAP date to JS Date object
            var oDate = new Date(parseInt(oRowData.ts_date.match(/\d+/)[0], 10));

            var sYear = oDate.getFullYear();
            var sMonth = String(oDate.getMonth() + 1).padStart(2, "0");
            var sDay = String(oDate.getDate()).padStart(2, "0");

            // Proper OData datetime format
            var sODataDate = `datetime'${sYear}-${sMonth}-${sDay}T00:00:00'`;

            //  Proper filter
            var sFilter = `emp_no eq '${oRowData.employeeNo}' and clock_date eq ${sODataDate}`;

            var that = this;
            this._setBusy(true);

            fetch(BASE_URL + `${API.TIMESHEET}?$filter=${encodeURIComponent(sFilter)}`,
                { method: "GET", headers: basicHeaders() })
                .then(function (r) {
                    if (!r.ok) throw new Error("Timesheet fetch failed: " + r.status);
                    return r.json();
                })
                .then(function (data) {

                    var aResults = data?.d?.results || [];

                    if (!aResults.length) {
                        MessageToast.show("No matching timesheet found");
                        return;
                    }

                    // Format the result like your existing formatter
                    var oFormatted = that._formatTimesheetResults(aResults)[0];

                    // Store in session
                    sessionStorage.setItem("timesheetData", JSON.stringify(oFormatted));

                    // Navigate
                    that.getOwnerComponent().getRouter().navTo("CreateJobsheet");
                })
                .catch(function (err) {
                    MessageBox.error("Failed to fetch timesheet data");
                })
                .finally(function () {
                    that._setBusy(false);
                });
        },

        onJobsheetView: function (oEvent) {
            const o = oEvent.getSource().getBindingContext().getObject();
            sessionStorage.setItem("status", o.status);
            this.getOwnerComponent().getRouter().navTo("JobsheetViewPage", { instanceId: o.workflowid, status: o.status });
        },

        onPressWorkflowLogs: function (oEvent) {
            const o = oEvent.getSource().getBindingContext().getObject();
            sessionStorage.setItem("status", o.status);
            this.getOwnerComponent().getRouter().navTo("WorkflowLogs", { instanceId: o.workflowid, status: o.status });
        },

        onBulkSubmit: function () {
            var oTable = this.byId("uid_table_timesheet");
            if (!oTable) { MessageToast.show("Timesheet table not found"); return; }
            var aSelected = oTable.getSelectedItems();
            if (!aSelected?.length) { MessageToast.show("Please select at least one timesheet"); return; }
            var that = this;
            MessageBox.confirm("Submit selected timesheets for approval?", {
                onClose: function (sAction) {
                    if (sAction !== MessageBox.Action.OK) return;
                    var oModel = that.getView().getModel();
                    aSelected.forEach(function (item) {
                        var p = item.getBindingContext().getPath();
                        oModel.setProperty(p + "/status", "Approved");
                        oModel.setProperty(p + "/approvedByEmpNo", "9001");
                        oModel.setProperty(p + "/approvedDate", new Date().toLocaleDateString("en-GB"));
                        oModel.setProperty(p + "/approvedTime", new Date().toLocaleTimeString("en-GB"));
                    });
                    oTable.removeSelections();
                    that._setTimesheetBulkSubmitEnabled(false);
                    MessageToast.show(aSelected.length + " timesheets submitted");
                }
            });
        },

        onReports: function () { this.getOwnerComponent().getRouter().navTo("Reports"); },
        onExportData: function () { MessageToast.show("Export placeholder"); },


    refreshKPIs: function () {

    var oModel = this.getView().getModel();

    // ── 1. Clear Timesheet UI ─────────────────────────
    ["uid_timesheet_date_from", "uid_timesheet_date_to"].forEach(id => {
        if (this.byId(id)) this.byId(id).setValue("");
    });

    if (this.byId("uid_search_timesheet")) this.byId("uid_search_timesheet").setValue("");
    if (this.byId("uid_timesheet_shift_filter")) this.byId("uid_timesheet_shift_filter").setSelectedKey("All");
    if (this.byId("uid_timesheet_company_filter")) this.byId("uid_timesheet_company_filter").setSelectedKey("All");
    if (this.byId("uid_timesheet_dept_filter")) this.byId("uid_timesheet_dept_filter").setSelectedKeys([]);
    if (this.byId("uid_timesheet_allocation_filter")) this.byId("uid_timesheet_allocation_filter").setSelectedKey("All");

    // ── 2. Clear Jobsheet UI ─────────────────────────
    ["uid_jobsheet_status_filter", "uid_jobsheet_company_filter"].forEach(id => {
        if (this.byId(id)) this.byId(id).setSelectedKey("All");
    });

    ["uid_jobsheet_date_from", "uid_jobsheet_date_to", "uid_search_jobsheet"].forEach(id => {
        if (this.byId(id)) this.byId(id).setValue("");
    });

    // ── 3. Reset Timesheet state ─────────────────────
    this._timesheetSearchQuery = "";
    this._timesheetDateFrom = null;
    this._timesheetDateTo = null;
    this._timesheetShiftFilter = "All";
    this._timesheetCompanyFilter = "All";
    this._timesheetDepartmentFilter = [];
    this._timesheetAllocationFilter = "All";
    this._timesheetAuthorizationData = null; // ✅ IMPORTANT RESET

    // ── 4. Reset Jobsheet state ──────────────────────
    this._jobsheetStatusFilter = "All";
    this._jobsheetDateFrom = null;
    this._jobsheetDateTo = null;
    this._jobsheetCompanyFilter = "All";
    this._jobsheetSearchQuery = "";
    this._jobsheetDirectMode = false;

    // ── 5. Reset pagination ──────────────────────────
    oModel.setProperty("/timesheetPagination", {
        currentPage: 1,
        itemsPerPage: oModel.getProperty("/timesheetPagination/itemsPerPage") || 5,
        totalPages: 0,
        totalItems: 0
    });

    oModel.setProperty("/jobsheetPagination", {
        currentPage: 1,
        itemsPerPage: oModel.getProperty("/jobsheetPagination/itemsPerPage") || 5,
        totalPages: 0,
        totalItems: 0
    });

    // ── 6. RESET JOBSHEET PIPELINE ───────────────
this._jobsheetBaseFilter = "";
this._matchedEmpNos = [];
this._jsAllEmpNos = [];
this._tsAllEmpNos = [];
this._jobsheetDirectMode = false;

// ── 7. RELOAD FULL FLOW ─────────────────────
this._checkAuthorizationAndLoadData();

    sap.m.MessageToast.show("Dashboard refreshed");
},

        // ================================================================
        // DATE HELPERS
        // ================================================================

        formatSapDateToDDMMYYYY: function (s) {
            if (!s) return "";
            var m = s.match(/\d+/); if (!m) return "";
            var d = new Date(parseInt(m[0], 10));
            return String(d.getDate()).padStart(2, "0") + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + d.getFullYear();
        },

        formatWorkThroughBreak: function (sKey) {
            if (!sKey) return "";
            return { lunch_break: "Lunch Break", tea_break: "Tea Break", dinner_break: "Dinner Break", supper_break: "Supper Break" }[sKey] || sKey;
        },

        _formatSapDate: function (sapDate) {
            if (!sapDate) return "";
            var d = new Date(parseInt(sapDate.match(/\d+/)[0], 10));
            return String(d.getDate()).padStart(2, "0") + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + d.getFullYear();
        },

        _convertDDMMYYYYToODataDateTime: function (dateStr) {
            if (!dateStr) return "";
            var p = dateStr.split("-"); if (p.length !== 3) return "";
            return "datetime'" + p[2] + "-" + p[1].padStart(2, "0") + "-" + p[0].padStart(2, "0") + "T00:00:00'";
        },

        _formatODataDate: function (sValue) {
            if (!sValue || !sValue.includes("/Date(")) return sValue || "";
            var d = new Date(parseInt(sValue.replace("/Date(", "").replace(")/", "")));
            return String(d.getDate()).padStart(2, "0") + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + d.getFullYear();
        }

    });
});