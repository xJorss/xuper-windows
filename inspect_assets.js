const fs = require('fs');

console.log('=== ASSETS ===');
function listDir(d) {
    fs.readdirSync(d).forEach(f => {
        const full = d + '/' + f;
        const stat = fs.statSync(full);
        if (stat.isDirectory()) {
            listDir(full);
        } else {
            console.log(full, '(' + stat.size + ' B)');
        }
    });
}
listDir('XuperTvarchivos/assets');

