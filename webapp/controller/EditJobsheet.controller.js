sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "sap/ui/model/json/JSONModel",
    "sap/m/MessageToast",
    "sap/m/MessageBox",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "kuokjobsheet/model/api"
], function (Controller, JSONModel, MessageToast, MessageBox, Filter, FilterOperator, API) {
    "use strict";

    // ---------------- CONFIG ---------------- //
    const TOKEN_URL = API.TOKEN_URL;
    const WF_BASE = API.WF_BASE;
    const CLIENT_ID =API.CLIENT_ID;
    const CLIENT_SECRET =  API.CLIENT_SECRET;
 
    const BASIC_USER = API.USER_NAME;
    const BASIC_PASS = API.PASSWORD
    const PROXY_BASE = API.BASE_URL;

    return Controller.extend("kuokjobsheet.controller.EditJobsheet", {

        // ============================================================
        // INIT
        // ============================================================
        onInit: function () {
            const oModel = new JSONModel({
                editJobsheet: {
                    jobsheetNumber: "",
                    employeeNumber: "",
                    employeeName: "",
                    date: "",
                    timeFrom: "",
                    timeTo: "",
                    duration: 0,
                    projectType: 0,
                    project: "",
                    wbsNo: "",
                    networkNo: "",
                    activityNo: "",
                    workOrderNo: "",
                    companyCode: "",
                    companyName: "",
                    departmentCode: "",
                    departmentName: "",
                    day: "",
                    publicHoliday: "No",
                    status_1: "",
                    workflowLogs: []
                },
                timesheetData: {},
                project: [],
                wbsNumbers: [],
                networkNumbers: [],
                activityNumbers: [],
                workOrderNumbers: [],
                companyList: [],
                departmentList: [],
                projectFull: [],
                wbsFull: [],
                networkFull: [],
                activityFull: [],
                workOrderFull: []
            });

            this.getView().setModel(oModel);
            this.oRouter = this.getOwnerComponent().getRouter();
            this.oRouter.getRoute("EditJobsheet").attachPatternMatched(this._onRouteMatched, this);

            // Load timesheet data from sessionStorage
            this._loadTimesheetData();
            
            // Extract email and role from URL
            this._extractUrlParams();

            // Load dropdown lists
            this._loadInitialLists();

          
        },

        // ============================================================
        // EXTRACT EMAIL AND ROLE FROM URL
        // ============================================================
        _extractUrlParams: function () {
            try {
                const urlParams = new URLSearchParams(window.location.search);
                const emailFromUrl = urlParams.get('email') || "";
                const roleFromUrl = urlParams.get('role') || "";
                const decodedEmail = decodeURIComponent(emailFromUrl);
                const decodedRole = decodeURIComponent(roleFromUrl);
                
                // Store in instance variables for use in submit
                this.userEmail = decodedEmail;
                this.userRole = decodedRole;
                
            } catch (err) {
                this.userEmail = "";
                this.userRole = "";
            }
        },

        // ============================================================
        // LOAD TIMESHEET DATA FROM SESSION STORAGE
        // ============================================================
        _loadTimesheetData: function () {
            try {
                const timesheetDataStr = sessionStorage.getItem('timesheetData');
                if (timesheetDataStr) {
                    const timesheetData = JSON.parse(timesheetDataStr);
                    this.getView().getModel().setProperty("/timesheetData", timesheetData);
                      // Load dropdown lists
                    this._loadInitialsJobsheets(timesheetData?.employeeNo);
                } else {
                    console.warn("No timesheetData found in sessionStorage");
                }
            } catch (err) {
                console.error("Error loading timesheetData from sessionStorage:", err);
            }
        },


        _loadInitialsJobsheets: function (employeeNo) {
            const that = this;

            fetch(
                PROXY_BASE + `${API.JOBSHEET_DATA}?$filter=emp_no eq '${employeeNo}'&$orderby=jobs_no desc`,
                {
                    method: "GET",
                    headers: {
                        "Authorization": this._authHeader(),
                        "Accept": "application/json"
                    }
                }
            )
                .then(function (res) {
                    if (!res.ok) {
                        throw new Error("Jobsheet API HTTP " + res.status);
                    }
                    return res.json();
                })
                .then(function (data) {
                    const results = data?.d?.results || [];

      

                    const oModel = that.getView().getModel();
                    oModel.setProperty("/jobsheetFull", results);

                })
                .catch(function (err) {
                    console.error("Jobsheet load error:", err);
                    MessageToast.show("Failed to load Jobsheet list");
                });
        },

        // ============================================================
        // INITIAL LIST LOAD
        // ============================================================
        _loadInitialLists: function () {
            this._loadNetworkNumbers();
            this._loadActivityNumbers();
            this._loadWorkOrderNumbers();
            this._loadCompanies();
            this._loadDepartments();
            this._loadProjects();
        },

        // ============================================================
        // ROUTE
        // ============================================================
        _onRouteMatched: async function (oEvent) {
            try {
                const args = oEvent.getParameter("arguments") || {};
                this.workflowInstanceId = args.instanceId;
                this.routeStatus = args.status || "";

                if (!this.workflowInstanceId) {
                    MessageToast.show("Missing instanceId");
                    return;
                }

                this.getView().setBusy(true);
                await this._loadContext(this.workflowInstanceId);

                if (this.routeStatus) {
                    this.getView().getModel().setProperty("/editJobsheet/status_1", this.routeStatus);
                }

            } catch (err) {
                console.error(err);
                MessageToast.show("Routing/load error: " + (err.message || err));
            } finally {
                this.getView().setBusy(false);
            }
        },

        // ============================================================
        // LOAD CONTEXT (STATUS-BASED)
        // ============================================================
        _loadContext: async function (instanceId) {
            const token = await this._getAccessToken();
            const res = await fetch(
                `${WF_BASE}/workflow-instances/${instanceId}/context`,
                { headers: { Authorization: "Bearer " + token } }
            );

            if (!res.ok) throw new Error(await res.text());
            const ctx = await res.json();

            let source;
            if (this.routeStatus === "Draft") {
                source = ctx?.startEvent?.jobsheetinputs;
            } else if (this.routeStatus === "Returned") {
                source = ctx?.form_approvalOfJobsheet_2;
            } else {
                source = ctx?.form_jobsheet_1;
            }

            if (!source) source = ctx;

            const mapped = this._mapContextFields(source);
            this.getView().getModel().setProperty("/editJobsheet", mapped);

            // Load dependent dropdowns based on selected values
            if (mapped.project) {
                await this._loadWBSByProject(mapped.project);
            }
            if (mapped.wbsNo) {
                const wbsList = this.getView().getModel().getProperty("/wbsNumbers");
                const wbsItem = wbsList.find(w => w.key === mapped.wbsNo);
                if (wbsItem && wbsItem.post1_wbs) {
                    await this._loadNetworkByWBS(wbsItem.post1_wbs);
                }
            }
            if (mapped.networkNo) {
                await this._loadActivityByNetwork(mapped.networkNo);
            }

            MessageToast.show("Jobsheet loaded");
        },

        // ============================================================
        // MAP CONTEXT → VIEW MODEL
        // ============================================================
        _mapContextFields: function (d) {
            const toUI = (v) => {
                if (!v) return "";
                if (/\/Date\(/.test(v)) {
                    const t = parseInt(v.match(/\d+/)[0], 10);
                    const dt = new Date(t);
                    return `${String(dt.getDate()).padStart(2, "0")}-${String(dt.getMonth() + 1).padStart(2, "0")}-${dt.getFullYear()}`;
                }
                return v;
            };

            return {
                jobsheetNumber: d.jobsheetNumber || d.JobSheetID || "",
                employeeNumber: d.employeeNumber || d.EmployeeNumber || "",
                employeeName: d.employeeName || d.EmployeeName || "",
                date: toUI(d.date || d.Date),
                timeFrom: d.timeFrom || d.TimeFrom || "",
                timeTo: d.timeTo || d.TimeTo || "",
                duration: Number(d.duration || d.Duration || 0),
                projectType: (d.assignmentType || d.AssignmentType || "").toLowerCase().includes("work") ? 1 : 0,
                project: d.projectNo || d.ProjectNo || "",
                wbsNo: d.wBSNo || d.WBSNo || "",
                networkNo: d.networkNo || d.NetworkNo || "",
                activityNo: d.activityNo || d.ActivityNo || "",
                workOrderNo: d.workOrderNo || d.WorkOrderNo || d.workOrder || "",
                companyCode: d.companyCode || d.CompanyCode || "",
                departmentCode: d.departmentCode || d.DepartmentCode || "",
                companyName: d.companyName || "",
                departmentName: d.departmentName || "",
                day: d.day || d.Days || "",
                publicHoliday: d.publicHoliday || d.Ph || "No",
                status_1: d.status_1 || d.status || d.Status || "",
                commentsFromApprover: d.commentsFromApprover || "",
                workflowLogs: d.workflowLogs || []
            };
        },

        // ============================================================
        // TIME CHANGE
        // ============================================================
        onEditJobsheetTimeChange: function () {
            const model = this.getView().getModel();
            const js = model.getProperty("/editJobsheet");

            const [h1, m1] = js.timeFrom?.split(":") || [0, 0];
            const [h2, m2] = js.timeTo?.split(":") || [0, 0];

            const t1 = Number(h1) * 60 + Number(m1);
            const t2 = Number(h2) * 60 + Number(m2);

            js.duration = t2 > t1 ? (t2 - t1) / 60 : 0;
            model.setProperty("/editJobsheet/duration", js.duration);
        },

        // ============================================================
        // PROJECT TYPE SELECT
        // ============================================================
        onEditProjectTypeSelect: function () {
            const model = this.getView().getModel();
            const projectType = model.getProperty("/editJobsheet/projectType");

            // Reset fields when switching project type
            if (projectType === 0) {
                model.setProperty("/editJobsheet/workOrderNo", "");
            } else {
                model.setProperty("/editJobsheet/project", "");
                model.setProperty("/editJobsheet/wbsNo", "");
                model.setProperty("/editJobsheet/networkNo", "");
                model.setProperty("/editJobsheet/activityNo", "");
            }
        },

        // ============================================================
        // VALIDATION
        // ============================================================
        _validate() {
            const js = this.getView().getModel().getProperty("/editJobsheet");

            if (!js.timeFrom || !js.timeTo) {
                MessageToast.show("Please enter Time From and Time To");
                return false;
            }

            if (js.projectType === 0) {
                if (!js.project) {
                    MessageToast.show("Please select Project Number");
                    return false;
                }
                if (!js.wbsNo) {
                    MessageToast.show("Please select WBS Number");
                    return false;
                }
                if (!js.networkNo) {
                    MessageToast.show("Please select Network Number");
                    return false;
                }
                if (!js.activityNo) {
                    MessageToast.show("Please select Activity Number");
                    return false;
                }
            } else {
                if (!js.workOrderNo) {
                    MessageToast.show("Please select Work Order Number");
                    return false;
                }
            }

            return true;
        },

        // ============================================================
        // SAVE (PATCH CONTEXT)
        // ============================================================
        onSaveEditJobsheet: async function () {
            if (!this._validate()) return;

            try {
                this.getView().setBusy(true);
                const lastTaskId = await this._getLastTaskId();
                const payload = this._buildSavePayload();
                await this._patchTask(lastTaskId, payload);
                MessageToast.show("Saved successfully");
            } catch (err) {
                MessageBox.error(err.message);
            } finally {
                this.getView().setBusy(false);
            }
        },

        // ============================================================
        // SUBMIT CLICK
        // ============================================================
        onSubmitEditJobsheet: async function () {
            if (!this._validate()) return;

            MessageBox.confirm("Submit Jobsheet?", {
                onClose: async (act) => {
                    if (act !== "OK") return;

                    try { 
                        this.getView().setBusy(true);
                        const lastTaskId = await this._getLastTaskId();
                        const payload = this._buildSubmitPayload();
                        await this._patchTask(lastTaskId, payload);
                        MessageToast.show("Submitted");
                        setTimeout(() => this.oRouter.navTo("Dashboard"), 500);
                    } catch (err) {
                        MessageBox.error(err.message);
                    } finally {
                        this.getView().setBusy(false);
                    }
                }
            });
        },

        // ============================================================
        // BUILD PAYLOAD (SAVE)
        // ============================================================
        _buildSavePayload() {
            const js = this.getView().getModel().getProperty("/editJobsheet");
            return {
                status: "COMPLETED",
                decision: "submit",
                context: {
                    employeeNumber: js.employeeNumber,
                    employeeName: js.employeeName,
                    date: this._toOData(js.date),
                    day: js.day,
                    departmentCode: js.departmentCode,
                    departmentName: js.departmentName,
                    companyCode: js.companyCode,
                    companyName: js.companyName,
                    jobsheetNumber: js.jobsheetNumber,
                    status: "Draft",
                    timeFrom: js.timeFrom,
                    timeTo: js.timeTo,
                    duration: String(js.duration),
                    assignmentType: js.projectType === 0 ? "Project" : "Work Order",
                    projectNo: js.project,
                    wBSNo: js.wbsNo,
                    networkNo: js.networkNo,
                    activityNo: js.activityNo,
                    workOrder: js.workOrderNo,
                    workOrderNo: js.workOrderNo,
                    requestorRole: this.userRole || sessionStorage.getItem("role") || "",
                    requestorEmail: this.userEmail || sessionStorage.getItem("email") || "",
                    jobsheetRequest: "1",
                    workflowLogs: js.workflowLogs
                }
            };
        },

        // ============================================================
        // BUILD PAYLOAD (SUBMIT)
        // ============================================================
        _buildSubmitPayload() {
            const js = this.getView().getModel().getProperty("/editJobsheet");
            return {
                status: "COMPLETED",
                decision: "submit",
                context: {
                    employeeNumber: js.employeeNumber,
                    employeeName: js.employeeName,
                    date: this._toOData(js.date),
                    day: js.day,
                    departmentCode: js.departmentCode,
                    departmentName: js.departmentName,
                    companyCode: js.companyCode,
                    companyName: js.companyName,
                    jobsheetNumber: js.jobsheetNumber,
                    status: "Pending",
                    timeFrom: js.timeFrom,
                    timeTo: js.timeTo,
                    duration: String(js.duration),
                    assignmentType: js.projectType === 0 ? "Project" : "Work Order",
                    projectNo: js.project,
                    wBSNo: js.wbsNo,
                    networkNo: js.networkNo,
                    activityNo: js.activityNo,
                    workOrderNo: js.workOrderNo,
                    
                    requestorRole: this.userRole || sessionStorage.getItem("role") || "",
                    requestorEmail: this.userEmail || sessionStorage.getItem("email") || "",
                    jobsheetRequest: "2",
                    workflowLogs: [
                        ...js.workflowLogs,
                        {
                            date_1: new Date().toISOString(),
                            comment: "",
                            status_1: "Pending",
                            email: this.userEmail || sessionStorage.getItem("email") || ""
                        } 
                    ]
                }
            };
        },

        // ============================================================
        // GET LAST TASK ID
        // ============================================================
        _getLastTaskId: async function () {
            const token = await this._getAccessToken();
            const url = `${WF_BASE}/task-instances?workflowInstanceId=${this.workflowInstanceId}`;
            const res = await fetch(url, {
                headers: { Authorization: "Bearer " + token }
            });

            if (!res.ok) throw new Error(await res.text());
            const tasks = await res.json();
            if (!tasks.length) throw new Error("No task found");
            return tasks[tasks.length - 1].id;
        },

        // ============================================================
        // PATCH TASK
        // ============================================================
        _patchTask: async function (taskId, payload) {
            const token = await this._getAccessToken();
            const res = await fetch(`${WF_BASE}/task-instances/${taskId}`, {
                method: "PATCH",
                headers: {
                    Authorization: "Bearer " + token,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(payload)
            });

            if (!res.ok) throw new Error(await res.text());
        },

        // ============================================================
        // CONVERT DATE TO ODATA
        // ============================================================
        _toOData(d) {
            if (!d) return d;
            const [dd, mm, yyyy] = d.split("-");
            return `/Date(${new Date(yyyy, mm - 1, dd).getTime()})/`;
        },

        // ============================================================
        // ACCESS TOKEN
        // ============================================================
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

            const json = await res.json();
            return json.access_token;
        },

        // ============================================================
        // AUTH HEADER
        // ============================================================
        _authHeader: function () {
            return "Basic " + btoa(BASIC_USER + ":" + BASIC_PASS);
        },

        // ============================================================
        // DROPDOWN LOADERS - DUMMY DATA
        // ============================================================
        _loadNetworkNumbers: function () {
            const dummy = [
                { key: "NW001", text: "NW001 - Dummy Network" },
                { key: "NW002", text: "NW002 - Network B" }
            ];
            this.getView().getModel().setProperty("/networkNumbers", dummy);
            this.getView().getModel().setProperty("/networkFull", dummy);
        },

        _loadActivityNumbers: function () {
            const dummy = [
                { key: "ACT001", text: "ACT001 - Activity A" },
                { key: "ACT002", text: "ACT002 - Activity B" }
            ];
            this.getView().getModel().setProperty("/activityNumbers", dummy);
            this.getView().getModel().setProperty("/activityFull", dummy);
        },

        // ============================================================
        // LOAD WORK ORDER NUMBERS (REAL API)
        // ============================================================
        _loadWorkOrderNumbers: function () {
            const that = this;

            fetch(
                PROXY_BASE + `${API.WORK_ORDER}?$orderby=aufnr asc`,
                {
                    method: "GET",
                    headers: {
                        "Authorization": this._authHeader(),
                        "Accept": "application/json"
                    }
                }
            )
                .then(function (res) {
                    if (!res.ok) {
                        throw new Error("Work Order API HTTP " + res.status);
                    }
                    return res.json();
                })
                .then(function (data) {
                    const results = data?.d?.results || [];

                    const workOrders = results.map(item => ({
                        key: item.aufnr || "",
                        text: `${item.aufnr || ""} - ${item.ktext || ""}`
                    }));

                    workOrders.sort((a, b) => a.key.localeCompare(b.key));

                    const oModel = that.getView().getModel();
                    oModel.setProperty("/workOrderNumbers", workOrders);
                    oModel.setProperty("/workOrderFull", workOrders);

                    const sSelectedWO = oModel.getProperty("/editJobsheet/workOrderNo");
                    if (sSelectedWO) {
                        const exists = workOrders.some(w => w.key === sSelectedWO);
                        if (exists) {
                            setTimeout(() => {
                                oModel.setProperty("/editJobsheet/workOrderNo", sSelectedWO);
                            }, 0);
                        }
                    }

                })
                .catch(function (err) {
                    console.error("Work Order load error:", err);
                    MessageToast.show("Failed to load Work Order list");
                });
        },

        _loadCompanies: function () {
            const dummy = [
                { key: "1000", text: "1000 - KUOK Company" },
                { key: "2000", text: "2000 - Demo Company" }
            ];
            this.getView().getModel().setProperty("/companyList", dummy);
        },

        _loadDepartments: function () {
            const dummy = [
                { key: "DPT-IT", text: "DPT-IT - IT Department" },
                { key: "DPT-HR", text: "DPT-HR - HR Department" }
            ];
            this.getView().getModel().setProperty("/departmentList", dummy);
        },

        // ============================================================
        // LOAD PROJECTS - WITH FULL LIST SUPPORT
        // ============================================================
        _loadProjects: function () {
            const that = this;

            fetch(PROXY_BASE + API.PROJECT, {
                method: "GET",
                headers: {
                    "Authorization": this._authHeader(),
                    "Accept": "application/json"
                }
            })
                .then(res => {
                    if (!res.ok) throw new Error("Project API HTTP " + res.status);
                    return res.json();
                })
                .then(data => {
                    const results = data?.d?.results || [];

                    const projects = results.map(item => ({
                        key: item.pspid,
                        text: `${item.pspid} - ${item.post1 || ""}`
                    }));

                    const oModel = that.getView().getModel();
                    oModel.setProperty("/project", projects);
                    oModel.setProperty("/projectFull", projects);

                    const sProject = oModel.getProperty("/editJobsheet/project");
                    if (sProject) {
                        const exists = projects.some(p => p.key === sProject);
                        if (exists) {
                            setTimeout(() => {
                                oModel.setProperty("/editJobsheet/project", sProject);
                                that._loadWBSByProject(sProject);
                            }, 0);
                        }
                    }
                })
                .catch(err => {
                    console.error("Project load error:", err);
                    MessageToast.show("Failed to load Project list");
                });
        },

        // ============================================================
        // PROJECT CHANGE HANDLER
        // ============================================================
        onProjectChange: function (oEvent) {
            const oItem = oEvent.getParameter("selectedItem");
            const sPspid = oItem ? oItem.getKey() : "";

            const model = this.getView().getModel();
            model.setProperty("/editJobsheet/wbsNo", "");
            model.setProperty("/editJobsheet/networkNo", "");
            model.setProperty("/editJobsheet/activityNo", "");
            model.setProperty("/wbsNumbers", []);
            model.setProperty("/networkNumbers", []);
            model.setProperty("/activityNumbers", []);

            if (!sPspid) return;
            this._loadWBSByProject(sPspid);
        },

        // ============================================================
        // LOAD WBS BY PROJECT
        // ============================================================
        _loadWBSByProject: function (pspid) {
            const that = this;
            const url = PROXY_BASE + `${API.WBS}?$filter=pspid eq '${pspid}'`;

            return fetch(url, {
                headers: {
                    "Authorization": this._authHeader(),
                    "Accept": "application/json"
                }
            })
                .then(res => res.json())
                .then(data => {
                    const list = (data?.d?.results || []).map(item => ({
                        key: item.posid,
                        text: `${item.posid} - ${item.post1_wbs || ""}`,
                        post1_wbs: item.post1_wbs
                    }));

                    that.getView().getModel().setProperty("/wbsNumbers", list);
                    that.getView().getModel().setProperty("/wbsFull", list);
                })
                .catch(err => {
                    console.error("WBS load error:", err);
                    MessageToast.show("Failed to load WBS");
                });
        },

        // ============================================================
        // WBS CHANGE HANDLER
        // ============================================================
        onWBSChange: function (oEvent) {
            const oItem = oEvent.getParameter("selectedItem");
            if (!oItem) return;

            const sKey = oItem.getKey();
            const model = this.getView().getModel();
            const wbsList = model.getProperty("/wbsNumbers");
            const wbsItem = wbsList.find(w => w.key === sKey);

            model.setProperty("/editJobsheet/networkNo", "");
            model.setProperty("/editJobsheet/activityNo", "");
            model.setProperty("/networkNumbers", []);
            model.setProperty("/activityNumbers", []);

            if (wbsItem && wbsItem.post1_wbs) {
                this._loadNetworkByWBS(wbsItem.post1_wbs);
            }
        },

        // ============================================================
        // LOAD NETWORK BY WBS
        // ============================================================
        _loadNetworkByWBS: function (post1_wbs) {
            const that = this;
            const url = PROXY_BASE + `${API.NETWORK_BY_WBS}?$filter=ktext eq '${post1_wbs}'`;

            return fetch(url, {
                headers: {
                    "Authorization": this._authHeader(),
                    "Accept": "application/json"
                }
            })
                .then(res => res.json())
                .then(data => {
                    const list = (data?.d?.results || []).map(item => ({
                        key: item.aufnr,
                        text: `${item.aufnr} - ${item.ktext || ""}`,
                        aufnr: item.aufnr
                    }));

                    that.getView().getModel().setProperty("/networkNumbers", list);
                    that.getView().getModel().setProperty("/networkFull", list);
                })
                .catch(err => {
                    console.error("Network load error:", err);
                });
        },

        // ============================================================
        // NETWORK CHANGE HANDLER
        // ============================================================
        onNetworkChange: function (oEvent) {
            const oItem = oEvent.getParameter("selectedItem");
            if (!oItem) return;

            const sAufnr = oItem.getKey();
            const model = this.getView().getModel();
            model.setProperty("/editJobsheet/activityNo", "");
            model.setProperty("/activityNumbers", []);

            if (sAufnr) {
                this._loadActivityByNetwork(sAufnr);
            }
        },

        // ============================================================
        // LOAD ACTIVITY BY NETWORK
        // ============================================================
        _loadActivityByNetwork: function (aufnr) {
            const that = this;
            const url = PROXY_BASE + `${API.ACTIVITY_BY_NETWORK}?$filter=aufnr eq '${aufnr}'`;

            return fetch(url, {
                headers: {
                    "Authorization": this._authHeader(),
                    "Accept": "application/json"
                }
            })
                .then(res => res.json())
                .then(data => {
                    const list = (data?.d?.results || []).map(item => ({
                        key: item.vornr,
                        text: `${item.vornr} - ${item.ltxa1 || ""}`
                    }));

                    that.getView().getModel().setProperty("/activityNumbers", list);
                    that.getView().getModel().setProperty("/activityFull", list);
                })
                .catch(err => {
                    console.error("Activity load error:", err);
                });
        },

        // ============================================================
        // FORMATTERS
        // ============================================================
        formatProjectFieldsVisible: function (i) {
            return i === 0;
        },

        formatWorkOrderFieldsVisible: function (i) {
            return i === 1;
        },

        // ============================================================
        // CANCEL / BACK
        // ============================================================
        _onCancelEditJobsheet: function () {
            this.oRouter.navTo("Dashboard");
        }

    });
});