sap.ui.define([], function () {
    "use strict";
    return {
        // DEV
    // USER_NAME: "MARK9BATCH",
    //     PASSWORD: "dsfhi@gf43$#@",

    //     TOKEN_URL: "https://devtyo-tlgm9pd3.authentication.jp10.hana.ondemand.com/oauth/token",
    //     CLIENT_ID: "sb-e9cc1a95-d05b-47d1-a278-b86f3cea4291!b3180|xsuaa!b1358",
    //     CLIENT_SECRET: "a024e418-1399-4411-b41c-2e1ac1b26236$25rAx1dZhKRhfYeT3LAY039U3kc0INC5yPZaYY7pviw=",
    //     WF_BASE: "https://kuok--singapore--limited-devksl-3bk1u0k3-dev-jobsheet-proxy-srv.cfapps.ap11.hana.ondemand.com/bpa/workflow/rest/v1",
    //     WF_DEFINITION_ID: "jp10.devtyo-tlgm9pd3.employeejobsheetprocess.jobsheetProcess",
    //     BASE_URL: "https://kuok--singapore--limited-devksl-3bk1u0k3-dev-jobsheet-proxy-srv.cfapps.ap11.hana.ondemand.com",
    


    // QAS

     USER_NAME: "MARK9BATCH",
        PASSWORD: "dsfhi@gf43$#@",

        TOKEN_URL: "https://qasksl-p1aqz3gz.authentication.ap11.hana.ondemand.com/oauth/token",
        WF_BASE: "https://kuok--singapore--limited-qasksl-p1aqz3gz-qas-jobsheet-proxy-srv.cfapps.ap11.hana.ondemand.com/bpa/workflow/rest/v1",
        CLIENT_ID: "sb-0e305a16-fac4-4282-87aa-232be33a2824!b15776|xsuaa!b10441",
        CLIENT_SECRET: "b905bb84-36a0-4243-b84a-b0e4e466313c$Cri86LGhorPa6biGKpo5O-2B52XIKxFQS-aBFCYOXls=",
        WF_DEFINITION_ID: "jp10.devtyo-tlgm9pd3.employeejobsheetprocess.jobsheetProcess",
        BASE_URL: "https://kuok--singapore--limited-qasksl-p1aqz3gz-qas-jobsheet-proxy-srv.cfapps.ap11.hana.ondemand.com",


    //PRD

    //  USER_NAME: "MARK9BATCH",
    //     PASSWORD: "dsfhi@gf43$#@",

    //     TOKEN_URL: "https://prdksl.authentication.ap11.hana.ondemand.com/oauth/token",
    //     WF_BASE: "https://kuok--singapore--limited-prdksl-prd-jobsheet-proxy-srv.cfapps.ap11.hana.ondemand.com/bpa/workflow/rest/v1",
    //     CLIENT_ID: "sb-a7446a28-a012-4ded-9af6-a17907835100!b17315|xsuaa!b10441",
    //     CLIENT_SECRET: "01c33e66-59c3-4e8d-b473-1f99f7626436$bCLnu3UAqHsiyABMSgpEs0YZBZ8XYOKfUj4Omq99mnk=",
    //     WF_DEFINITION_ID: "jp10.devtyo-tlgm9pd3.employeejobsheetprocess.jobsheetProcess",
    //     BASE_URL: "https://kuok--singapore--limited-prdksl-prd-jobsheet-proxy-srv.cfapps.ap11.hana.ondemand.com",
        
        

        NETWORK: "/sap/opu/odata/sap/ZAPI_JS_NETWORK_C_CDS",
        ACTIVITY: "/sap/opu/odata/sap/ZAPI_JS_ACTIVITY_C_CDS",
        WBS: "/sap/opu/odata/sap/ZAPI_JS_WBS_C_CDS",
        COMPANY_CODE: "/sap/opu/odata/sap/ZAPI_COCODE_JS_DU_CDS",
        JOBSHEET_DATA: "/sap/opu/odata/sap/ZAPIT_JS_DBRD_DD_CDS/ZAPIT_JS_DBRD_DD",
        PROJECT: "/sap/opu/odata/sap/ZAPI_JS_PROJ_C_CDS",
        WORK_ORDER: "/sap/opu/odata/sap/ZAPI_JS_M_ORD_DD_CDS/ZAPI_JS_M_ORD_DD",
        WBS_IMHR: "/sap/opu/odata/sap/ZAPI_JS_WBS_IMHR_DD_CDS/ZAPI_JS_WBS_IMHR_DD",
        NETWORK_BY_WBS: "/sap/opu/odata/sap/ZAPI_JS_NETW_DD_CDS/ZAPI_JS_NETW_DD",
        ACTIVITY_BY_NETWORK: "/sap/opu/odata/sap/ZAPI_JS_ACTIVIT_DD_CDS/ZAPI_JS_ACTIVIT_DD",
        HOUR_CAL: "/sap/opu/odata/sap/ZAPI_JS_DBRD_SRV/ZAPIS_CALC_HRSSet",
        AUTHORIZATION: "/sap/opu/odata/sap/ZAPIT_BTP_AGR_51_SRV/ZAPIT_BTP_AGR_51Set",
        EMPLOYEE_MASTER: "/sap/opu/odata/sap/ZAPIT_EMP_MST_JS_CDS_CDS",
        TIMESHEET: "/sap/opu/odata/sap/ZAPIT_TIMESHEET_DD_CDS",
        SHIFT_MASTER: "/sap/opu/odata/sap/ZAPIT_SFT_MASTER_DD_CDS",
        GENERATE_JOBSHEET_NO: "/sap/opu/odata/sap/ZAPI_JOBSHEET_NO_SRV/ZAPIS_JS_NOSet",


        REPORT: "/sap/opu/odata/sap/ZAPI_JOBSHEET_REPORTS_CDS/ZAPI_JOBSHEET_REPORTS",

        DEPARTMENT: "/sap/opu/odata/sap/ZAPI_JS_DEPT_FLTR_DD_CDS",

        UPDATE_ALLOCATION: "/sap/opu/odata/sap/ZAPI_JS_TIMESHEET_SRV/ZAPIT_TS_HDRSet",

        DETERMINE_APPROVER: "/sap/opu/odata/sap/ZAPI_DETERMINE_APPROVER_SRV/ZAPIS_DETERMINE_APPROVERSet",

        DEEP_SUBMIT_JOBSHEET: "/sap/opu/odata/sap/ZAPI_JS_SUBMIT_DBRD_SRV/ZAPIT_JS_HDRSet",

    };
});