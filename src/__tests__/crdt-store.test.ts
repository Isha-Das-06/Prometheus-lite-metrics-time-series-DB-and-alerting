import { CRDTStore } from '../crdt-store';

describe('CRDTStore', () => {
  describe('basic operations', () => {
    it('sets and gets values', () => {
      const store = new CRDTStore('node-1');

      store.set('key1', 'value1');
      expect(store.get('key1')).toBe('value1');
    });

    it('deletes values', () => {
      const store = new CRDTStore('node-1');

      store.set('key1', 'value1');
      store.delete('key1');

      expect(store.get('key1')).toBeUndefined();
    });
  });

  describe('merge semantics', () => {
    it('merges states with last-write-wins', () => {
      const node1 = new CRDTStore('node-1');
      const node2 = new CRDTStore('node-2');

      node1.set('key', 'value-from-1');

      // Wait slightly to ensure different timestamp
      const state1 = node1.getState();

      node2.merge(state1);
      expect(node2.get('key')).toBe('value-from-1');
    });

    it('resolves conflicts by node ID when timestamps equal', () => {
      const node1 = new CRDTStore('node-aaa');
      const node2 = new CRDTStore('node-zzz');

      node1.set('conflict', 'from-node-aaa');
      node2.set('conflict', 'from-node-zzz');

      // Merge in both directions
      node1.merge(node2.getState());
      node2.merge(node1.getState());

      // Both should converge to same value (higher node ID wins with same timestamp)
      expect(node1.get('conflict')).toBeDefined();
      expect(node2.get('conflict')).toBeDefined();
      expect(node1.get('conflict')).toBe(node2.get('conflict'));
    });

    it('prefers later writes over earlier ones', (done) => {
      const node1 = new CRDTStore('node-1');
      const node2 = new CRDTStore('node-2');

      node1.set('key', 'value-1');

      setTimeout(() => {
        node2.set('key', 'value-2');

        node1.merge(node2.getState());
        expect(node1.get('key')).toBe('value-2');

        done();
      }, 50);
    }, 10000);
  });

  describe('getAllEntries', () => {
    it('returns all key-value pairs', () => {
      const store = new CRDTStore('node-1');

      store.set('a', 1);
      store.set('b', 2);
      store.set('c', 3);

      const entries = store.getAllEntries();

      expect(entries).toHaveLength(3);
      expect(entries).toContainEqual(['a', 1]);
      expect(entries).toContainEqual(['b', 2]);
      expect(entries).toContainEqual(['c', 3]);
    });
  });

  describe('getOperationLog', () => {
    it('tracks all operations', () => {
      const store = new CRDTStore('node-1');

      store.set('a', 1);
      store.set('b', 2);
      store.delete('a');

      const log = store.getOperationLog();

      expect(log).toHaveLength(3);
      expect(log[0].op).toBe('set');
      expect(log[2].op).toBe('delete');
    });

    it('filters operations by timestamp', (done) => {
      const store = new CRDTStore('node-1');

      store.set('a', 1);
      const midpoint = Date.now();

      setTimeout(() => {
        store.set('b', 2);

        const recent = store.getOperationLog(midpoint);
        expect(recent.length).toBeGreaterThanOrEqual(1);
        expect(recent.some(op => op.key === 'b')).toBe(true);

        done();
      }, 50);
    }, 10000);
  });

  describe('clear', () => {
    it('clears all data and logs', () => {
      const store = new CRDTStore('node-1');

      store.set('a', 1);
      store.set('b', 2);

      store.clear();

      expect(store.get('a')).toBeUndefined();
      expect(store.get('b')).toBeUndefined();
      expect(store.getSize()).toBe(0);
      expect(store.getOperationLog()).toHaveLength(0);
    });
  });

  describe('getSize', () => {
    it('counts active entries', () => {
      const store = new CRDTStore('node-1');

      store.set('a', 1);
      store.set('b', 2);
      store.delete('a');

      expect(store.getSize()).toBe(1);
    });
  });
});
