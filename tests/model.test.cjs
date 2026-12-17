// Run: node --test tests/model.test.cjs
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../content.js"), "utf8").replace(/\r\n/g,"\n");
function setup() {
  const storage = {};
  const code = source.replace("  init();\n})();", "  return {state,parseDateTabName,buildFolderModel,moveFolder,ensureAnnualFolders,matchingTabs,ruleMatches,sanitizeOrganization,makeBackup,validBackup,historyStep,assignTabToFolder,saveState,reconcileSheetNames,importBackup,localizedMonth};\n})();");
  assert.notEqual(code, source);
  const api = vm.runInNewContext(code, {chrome:{storage:{local:{set(values){Object.assign(storage,values)}}}}});
  const tab = (name, stableId = null, isActive = false) => ({name,stableId,isActive,dateInfo:api.parseDateTabName(name)});
  api.state.tabs = [tab("01/01/2027"),tab("02/02/2027",null,true),tab("Factura A","12"),tab("Dashboard")];
  api.state.customFolders = [{id:"f",name:"Facturación",tabNames:[]},{id:"archive",name:"Archivo",tabNames:[]}];
  api.saveState(false);
  return {api,tab,storage};
}
test("date grouping, annual nesting and manual order",()=>{
  const {api}=setup();const s=api.state;
  assert.equal(api.buildFolderModel().roots.length,4);
  s.autoYears=true;assert.equal(api.ensureAnnualFolders(),true);
  let m=api.buildFolderModel();assert.equal(m.byId.get("year_2027").children.length,2);
  assert.equal(m.byId.get("year_2027").totalTabs,2);assert.equal(m.byId.get("year_2027").hasActiveTab,true);
  assert.equal(api.moveFolder("auto_2027_02","auto_2027_01","before"),true);
  assert.equal(api.buildFolderModel().byId.get("year_2027").children[0].id,"auto_2027_02");
  assert.equal(api.moveFolder("year_2027","auto_2027_02","inside"),false);
  assert.equal(api.moveFolder("auto_2027_01",null,"root"),true);
  api.ensureAnnualFolders();assert.equal(api.buildFolderModel().byId.get("auto_2027_01").parentId,null);
});
test("rules, search, manual override, undo and redo",()=>{
  const {api}=setup();const s=api.state;
  s.rules=[{pattern:"factura",mode:"contains",folderId:"f",enabled:true}];api.saveState(false);
  assert.equal(api.matchingTabs("facturacion",api.buildFolderModel()).length,1);
  api.assignTabToFolder("Factura A",null,true,true);api.saveState();
  assert.equal(api.buildFolderModel().fixedTabs.some(t=>t.name==="Factura A"),true);
  assert.equal(api.historyStep(),true);
  assert.equal(api.buildFolderModel().byId.get("f").tabs[0].name,"Factura A");
  assert.equal(api.historyStep(true),true);
  assert.equal(s.tabRootOverrides.includes("Factura A"),true);
});
test("stable ID rename migration and fallback locale",()=>{
  const {api,tab}=setup();const s=api.state;
  s.tabIdentities={"12":"Factura A"};s.favorites=["Factura A"];
  api.reconcileSheetNames([tab("Factura B","12")]);
  assert.equal(s.favorites[0],"Factura B");
  s.language="en";assert.equal(api.localizedMonth(1,2027,"ENERO 2027"),"JANUARY 2027");
});
test("validated backup and lock",()=>{
  const {api}=setup();const s=api.state;const backup=api.makeBackup();
  assert.equal(api.validBackup(backup),true);
  assert.equal(api.importBackup(backup),true);
  assert.equal(api.sanitizeOrganization({customFolders:[{id:"__proto__",name:"bad"}]}).customFolders.length,0);
  s.barLocked=true;
  assert.equal(api.moveFolder("f","archive","inside"),false);
  assert.equal(api.importBackup(backup),false);
  assert.equal(api.historyStep(),false);
});
