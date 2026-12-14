const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
fs.mkdirSync(path.join(root,'dist'),{recursive:true});
for(const name of ['index.html','welcome.html','home.html','home.css','home.js','pilot.html','pilot.js','workspace-theme.css','automatic-vision.js','styles.css','app.js','collections.json','public-data.js','learned-vision.js','demo.html','demo.css','demo-ui.js','public-explorer.js','framework-demo.js','collection.html','local-collection.js','local-ui.js','stewardship-loop.js','preservation-learning.js','visitor-workspace.js','sample-museums.html','sample-museums.css','sample-museums.js','sample-museums-ui.js','visitor-collection-client.js','visitor-artifact.js','personal-collection-ui.js']){
 fs.copyFileSync(path.join(root,'public',name),path.join(root,'dist',name));
}
fs.copyFileSync(path.join(root,'public','index.html'),path.join(root,'dist','workspace.html'));
fs.copyFileSync(path.join(root,'public','home.html'),path.join(root,'dist','index.html'));
console.log('DIR-CSAF static frontend built');
