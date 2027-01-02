import {
  type BindingHost,
  testChanges,
  testRaw,
  testStores,
} from '../../../test-support/binding/index.js';
import { FakeBrowser } from './support/browser.js';

const load = async (): Promise<BindingHost> => {
  const browser = new FakeBrowser();
  const mhkv = await browser.load();
  let directories = 0;
  return {
    mhkv,
    newDirectory: () => `/stores/${++directories}`,
    async corrupt(directory, id) {
      await mhkv.close();
      await browser.corrupt(`${directory}/${id}`, 5);
      return browser.load();
    },
  };
};

testStores(load);
testChanges(load);
testRaw(load);
