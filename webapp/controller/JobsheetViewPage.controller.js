sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageToast",
    "kuokjobsheet/model/api"
], function (Controller, JSONModel, MessageToast, API) {
    "use strict";

    const TOKEN_URL = API.TOKEN_URL;
    const WF_BASE = API.WF_BASE;

    const CLIENT_ID = API.CLIENT_ID;
    const CLIENT_SECRET = API.CLIENT_SECRET;

    const BASIC_USER = API.USER_NAME;
    const BASIC_PASS =  API.PASSWORD;
    const PROXY_BASE = API.BASE_URL;

    return Controller.extend("kuokjobsheet.controller.JobsheetViewPage", {

        /* =========================================================== */
        /* Lifecycle                                                   */
        /* =========================================================== */
 
        onInit: function () {
            this.getView().setModel(new JSONModel({
                viewData: {},
                timesheetData: {},
                hasData: false
            }));

            this.getOwnerComponent()
                .getRouter()
                .getRoute("JobsheetViewPage")
                .attachPatternMatched(this._onRouteMatched, this);
        },

        async _onRouteMatched(oEvent) {
            const instanceId = oEvent.getParameter("arguments").instanceId;
            const status = oEvent.getParameter("arguments").status || "";

            this.workflowInstanceId = instanceId;
            this.currentStatus = status;

            await this._loadContext(instanceId, status);
        },

        /* =========================================================== */
        /* Workflow Context Load                                       */
        /* =========================================================== */

        async _loadContext(instanceId, status) {
            try {
                const token = await this._getAccessToken();

                const res = await fetch(
                    `${WF_BASE}/workflow-instances/${instanceId}/context`,
                    {
                        headers: {
                            Authorization: "Bearer " + token,
                            Accept: "application/json"
                        }
                    }
                );

                if (!res.ok) {
                    throw new Error("Context load failed");
                }

                const ctx = await res.json();
                const normalized = this._normalizeContext(ctx, status);

                const oModel = this.getView().getModel();
                oModel.setProperty("/viewData", normalized);
                oModel.setProperty("/hasData", true);

                //  Load timesheet data based on employee number
                if (normalized.employeeNumber) {
                   await this._loadTimesheetData(normalized.employeeNumber, normalized.tsDate);
                }

            } catch (e) {
                console.error(e);
                MessageToast.show("Failed to load Jobsheet data");
            }
        },

        /* =========================================================== */
        /* LOAD TIMESHEET DATA FROM API                                */
        /* =========================================================== */

        async _loadTimesheetData(employeeNumber, tsDate) {
    try {

        this.getView().getModel().setProperty("/timesheetData", {});
        
        let filter = `emp_no eq '${employeeNumber}'`;

        if (tsDate) {
            // Step 1: Parse /Date(ms)/ → date parts
            const t = parseInt(tsDate.match(/\d+/)[0], 10);
            const dt = new Date(t);
            const dd = String(dt.getDate()).padStart(2, "0");
            const mm = String(dt.getMonth() + 1).padStart(2, "0");
            const yyyy = dt.getFullYear();

            // Step 2: Build datetime'YYYY-MM-DDT00:00:00' — same as EditJobsheet
            const sODataDateTime = `datetime'${yyyy}-${mm}-${dd}T00:00:00'`;

            filter += ` and clock_date eq ${sODataDateTime}`;
        }

        const url = `${PROXY_BASE}${API.TIMESHEET}?$filter=${filter}`;
        
        const res = await fetch(url, {
            method: "GET",
            headers: {
                "Authorization": this._authHeader(),
                "Accept": "application/json"
            }
                });

                if (!res.ok) {
                    throw new Error("Timesheet API HTTP " + res.status);
                }

                const data = await res.json();
                const results = data?.d?.results || [];

                if (results.length > 0) {
                    const timesheetData = results[0];
                    
                    // Format the timesheet data
                    const formattedData = {
                        employeeNo: timesheetData.emp_no || "",
                        employeeCardNum: timesheetData.emp_cardnum || "",
                        employeeCoCode: timesheetData.emp_cocode || "",
                        skillSetCode: timesheetData.skill_set_code || "",
                        departmentCode: timesheetData.dept_code || "",
                        ccCode: timesheetData.cc_code || "",
                        otGrpCode: timesheetData.ot_grp_code || "",
                        clockDate: this._formatODataDate(timesheetData.clock_date),
                        day: timesheetData.day_js || "",
                        shiftCode: timesheetData.shift_code || "",
                        readerNoIn: timesheetData.reader_no_in || "",
                        timeIn: timesheetData.time_in || "",
                        timeOut: timesheetData.time_out || "",
                        normalHrs: parseFloat(timesheetData.normal_hrs) || 0,
                        ot1: parseFloat(timesheetData.ot1_0) || 0,
                        ot1_5: parseFloat(timesheetData.ot1_5) || 0,
                        ot2: parseFloat(timesheetData.ot2_0) || 0,
                        ot3: parseFloat(timesheetData.ot3_0) || 0,
                        ot4: parseFloat(timesheetData.ot4_0) || 0,
                        otHrsNonOt: parseFloat(timesheetData.ot_hrs_non_ot) || 0,
                        workThrough: timesheetData.work_through || "",
                        leave: timesheetData.leave_js || "",
                        publicHoliday: timesheetData.ph || "",
                        approvedBy: timesheetData.ts_approved_by || "",
                        approvedDate: timesheetData.ts_approved_date || "",
                        approvedTime: timesheetData.ts_approved_time || "",
                        status: timesheetData.status_js || ""
                    };

                    this.getView().getModel().setProperty("/timesheetData", formattedData);
                } else {
                    console.warn("No timesheet data found for employee:", employeeNumber);
                }

            } catch (err) {
                console.error("Timesheet load error:", err);
                MessageToast.show("Failed to load timesheet data");
            }
        },

        _convertDDMMYYYYToODataDateTime: function (dateStr) {
    if (!dateStr) return "";

    const parts = dateStr.split("-");
    if (parts.length !== 3) return "";

    const dd = parts[0].padStart(2, "0");
    const mm = parts[1].padStart(2, "0");
    const yyyy = parts[2];

    return "datetime'" + yyyy + "-" + mm + "-" + dd + "T00:00:00'";
},

        /* =========================================================== */
        /* CONTEXT NORMALIZATION (IMPORTANT PART)                      */
        /* =========================================================== */

        _normalizeContext(ctx, status) {
            let src = {};

            /* ---------- Priority order ---------- */

            if (status === "Pending" || status === "Reversal Approve" || status == "") {
                src = ctx.form_jobsheet_1
            } else if (status === "Approved" || status === "Reversed") {
                src = ctx.form_approvalOfJobsheet_2
            } else if (status === "Returned") {
                src = ctx.form_approvalOfJobsheet_2
            } else {
                src = ctx.startEvent?.jobsheetinputs
            }

            /* ---------- Unified View Model ---------- */
            return {
                jobsheetNumber: src.jobsheetNumber || src.JobSheetID || "",
                employeeName: src.employeeName || src.EmployeeName || "",
                employeeNumber: src.employeeNumber || src.EmployeeNumber || "",
                companyName: src.companyName || src.CompanyName || "",
                companyCode: src.companyCode || src.CompanyCode || "",
                departmentName: src.departmentName || src.DeptName || "",
                departmentCode: src.departmentCode || src.DepartmentCode || "",
                assignmentType: src.assignmentType || src.AssignmentType || "",
                projectNo: src.projectNo || src.ProjectNo || "",
                wBSNo: src.wBSNo || src.WBSNo || "",
                networkNo: src.networkNo || src.NetworkNo || "",
                activityNo: src.activityNo || src.ActivityNo || "",
                timeFrom: src.timeFrom || src.TimeFrom || "",
                timeTo: src.timeTo || src.TimeTo || "",
                duration: src.duration || src.Duration || "",
                day: src.day || src.Days || "",
                publicHoliday: src.ph || src.Ph || "",
                status: src.status || src.status_1 || src.Status || "Draft",
                workOrderNo: src.WorkOrderNo || src.workOrderNo || src.workOrder,
                date: this._formatODataDate(src.date || src.Date),
                tsDate: src.tsDate || src.TS_DATE || src.TsDate || src.timesheetDate || src.TimesheetDate || "",
                approvedDate: this._formatODataDate(src.approvedDate)
            };
        },

        /* =========================================================== */
        /* Formatters                                                 */
        /* =========================================================== */

        _formatODataDate(value) {
            if (!value) return "";

            const ms = parseInt(String(value).replace(/\D/g, ""), 10);
            if (isNaN(ms)) return "";

            const d = new Date(ms);
            return `${String(d.getDate()).padStart(2, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${d.getFullYear()}`;
        },

        // formatStatusState(status) {
        //     switch ((status || "").toLowerCase()) {
        //         case "pending": return "Warning";
        //         case "approved": return "Success";
        //         case "rejected": return "Error";
        //         case "returned": return "Error"; 
        //         default: return "None";
        //     }
        // },

        /* =========================================================== */
        /* AUTH HEADER                                                */
        /* =========================================================== */

        _authHeader: function () {
            return "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS);
        },

        /* =========================================================== */
        /* OAuth                                                      */ 
        /* =========================================================== */

        async _getAccessToken() {
            const body = new URLSearchParams({ grant_type: "client_credentials" });

            const res = await fetch(TOKEN_URL, { 
                method: "POST",
                headers: {
                    Authorization: "Basic " + btoa(CLIENT_ID + ":" + CLIENT_SECRET),
                    "Content-Type": "application/x-www-form-urlencoded"
                },
                body
            });

            const data = await res.json();
            return data.access_token;
        },

        onNavBack() {
            history.back();
        },

        onRefresh() {
            if (this.workflowInstanceId && this.currentStatus) {
                this._loadContext(this.workflowInstanceId, this.currentStatus);
            }
        },

          formatStatusState: function (sStatus) {
            if (!sStatus) {
                return "None";
            }

            const s = sStatus.toLowerCase();

            if (s === "approved" || s === "completed") {
                return "Success";
            }

            if (s === "pending") {
                return "Information";
            }

            if (s === "returned" || s === "withdrawn") {
                return "Warning";
            }

            if (s === "revapprove" || s === "reversal approve") {
                return "Warning";
            }

            if (s === "reversed") {
                return "Success";
            }

            return "None";
        },

        formatStatusText: function (sStatus) {
            if (!sStatus) {
                return "";
            }

            const s = sStatus.toString().toLowerCase();

            if (s === "revapprove") {
                return "Reversal Approve";
            }

            if (s === "reversed") {
                return "Reversed";
            }

            // Default formatting
            return sStatus.charAt(0).toUpperCase() + sStatus.slice(1).toLowerCase();
        },
    });
});