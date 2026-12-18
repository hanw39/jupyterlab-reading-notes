const webpack=require("webpack"),path=require("path"),fs=require("fs");
const {name,version}=require("./package.json");
const deps={"@lumino/widgets":"^2.0.0","@jupyterlab/notebook":"^4.0.0","@jupyterlab/services":"^7.0.0","@jupyterlab/ui-components":"^4.0.0"};
const shared=Object.fromEntries(Object.keys(deps).map(key=>[key,{singleton:true,requiredVersion:false,import:false}]));
webpack({mode:"production",entry:{},output:{path:path.join(__dirname,"dist/static"),uniqueName:name,publicPath:"auto",filename:"[name].[contenthash].js",clean:true},
module:{rules:[{test:/\.css$/,type:"asset/source"}]},
plugins:[new webpack.container.ModuleFederationPlugin({name,library:{type:"var",name:["_JUPYTERLAB",name]},filename:"remoteEntry.[contenthash].js",exposes:{"./extension":"./main.js"},shared})]},(err,stats)=>{
if(err||stats.hasErrors()){console.error(err||stats.toString());process.exitCode=1;return}
const load="static/"+fs.readdirSync("dist/static").find(n=>n.startsWith("remoteEntry."));
fs.writeFileSync("dist/package.json",JSON.stringify({name,version,description:"Notebook 阅读批注与 Codex 问答",dependencies:deps,jupyterlab:{extension:true,_build:{load,extension:"./extension"}}},null,2));console.log(load);
});
