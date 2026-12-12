'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {_electron} = require('playwright');

(async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gitboard-first-run.')));
  const home = path.join(dir,'home'), profile = path.join(dir,'profile');
  const repo = path.join(dir,'first-repo');
  const env = {...process.env, HOME:home, GIT_CONFIG_NOSYSTEM:'1'};
  const git = (...args) => execFileSync('/usr/bin/git', ['-C',repo,...args], {env,stdio:'ignore'});
  let app;
  const launch = () => _electron.launch({args:['.','--user-data-dir='+profile],env});
  try {
    await fs.mkdir(home); await fs.mkdir(repo);
    git('init','-b','main');
    git('-c','user.name=GitBoard test','-c','user.email=gitboard@example.invalid','commit','--allow-empty','-m','seed');
    app = await launch();
    let page = await app.firstWindow();
    page.setDefaultTimeout(8000);
    const invokePicker = selection => app.evaluate(({dialog}, choice) => {
      dialog.showOpenDialog = async () => ({canceled:false,filePaths:[choice]});
    }, selection);
    await page.getByText('还没有仓库',{exact:true}).waitFor();
    assert.equal(await page.getByRole('group',{name:'视觉版本'}).count(),0);
    assert.equal(await page.locator('.window[data-ab=k]').count(),1);
    await invokePicker(home);
    await page.getByRole('button',{name:'添加本地 Git 仓库',exact:true}).click();
    await page.getByText('所选目录不是可读取的 Git 工作树',{exact:true}).waitFor();
    await invokePicker(repo);
    await page.getByRole('button',{name:'添加本地 Git 仓库',exact:true}).click();
    const repoRow = () => page.locator('.repo-row').filter({has:page.locator('.row-name[title="first-repo"]')});
    await repoRow().waitFor();
    await page.getByRole('button',{name:'添加仓库',exact:true}).click();
    await page.getByText('这个仓库已经在看板上',{exact:true}).waitFor();
    await page.getByRole('button',{name:'新建分组',exact:true}).click();
    await page.getByRole('textbox',{name:'分组名称',exact:true}).fill('本机组');
    await page.getByRole('dialog').getByRole('button',{name:/^新\s*建$/}).click();
    const group = () => page.getByRole('region',{name:'本机组',exact:true});
    await group().waitFor();
    await repoRow().locator('.preview-grip').dragTo(group().locator('.preview-group-heading'), {targetPosition:{x:135,y:14}});
    await group().locator('.row-name[title="first-repo"]').waitFor();
    await repoRow().locator('.row-name').click({button:'right'});
    await page.getByRole('menuitem',{name:/修改显示名称/}).click();
    const alias = page.getByRole('textbox',{name:'仓库显示名称'});
    await alias.fill('本机别名');
    await alias.press('Enter');
    await group().getByText('本机别名',{exact:true}).waitFor();
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    page.setDefaultTimeout(8000);
    await group().getByText('本机别名',{exact:true}).waitFor();
    await page.getByRole('textbox',{name:/搜索仓库/}).fill('first-repo');
    await group().getByText('本机别名',{exact:true}).waitFor();
    await group().getByRole('button',{name:'查看详情',exact:true}).click();
    await page.getByRole('button',{name:'修改显示名称',exact:true}).click();
    await page.getByRole('button',{name:'恢复原名'}).click();
    await page.getByRole('textbox',{name:'仓库显示名称'}).press('Enter');
    await group().locator('.row-name[title="first-repo"]').waitFor();
    await assert.rejects(fs.stat(path.join(home,'Library','Application Support','GitBoard','board.json')), {code:'ENOENT'});
    console.log('PASS isolated Electron first run, folder selection validation, duplicate rejection, new group, native drag, relaunch persistence, untouched SwiftUI config');
  } finally {
    if (app) await app.close().catch(() => {});
  }
})().catch(e=>{console.error(e);process.exitCode=1});
