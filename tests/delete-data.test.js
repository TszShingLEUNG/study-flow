import test from 'node:test';
import assert from 'node:assert/strict';
import { deleteRevisionData } from '../delete-data.js';

function setup(versions, { storageError, rpcError, fetchError } = {}) {
  const calls = [];
  const client = {
    from(table) {
      assert.equal(table, 'revision_material_versions');
      return {
        select(columns, options) {
          assert.equal(columns, 'id,file_path');
          assert.equal(options.count, 'exact');
          return {
            eq(column, value) {
              calls.push({ type: 'filter', column, value });
              return {
                order() {
                  return {
                    async range(start, end) {
                      calls.push({ type: 'range', start, end });
                      return { data: versions.slice(start, end + 1), count: versions.length, error: fetchError };
                    }
                  };
                }
              };
            }
          };
        }
      };
    },
    storage: {
      from(bucket) {
        assert.equal(bucket, 'revision-materials');
        return { async remove(paths) { calls.push({ type: 'remove', paths }); return { error: storageError }; } };
      }
    },
    async rpc(name, args) {
      calls.push({ type: 'rpc', name, args });
      return { error: rpcError };
    }
  };
  return { client, calls };
}

const version = (id) => ({ id, file_path: `user/${id}/source` });

test('deletes only the selected material files before its database records', async () => {
  const { client, calls } = setup([version('b'), version('a')]);
  await deleteRevisionData(client, 'user', 'material', 'material-id');
  assert.deepEqual(calls, [
    { type: 'filter', column: 'material_id', value: 'material-id' },
    { type: 'range', start: 0, end: 199 },
    { type: 'remove', paths: ['user/b/source', 'user/a/source'] },
    { type: 'rpc', name: 'revision_delete_data', args: {
      target_kind: 'material', target_id: 'material-id',
      expected_versions: ['a:user/a/source', 'b:user/b/source']
    } }
  ]);
});

test('loads every version and chunks storage removals for a course', async () => {
  const versions = Array.from({ length: 205 }, (_, i) => version(String(i).padStart(3, '0')));
  const { client, calls } = setup(versions);
  await deleteRevisionData(client, 'user', 'course', 'course-id');
  assert.deepEqual(calls.filter((call) => call.type === 'range').map(({ start }) => start), [0, 200]);
  assert.deepEqual(calls.filter((call) => call.type === 'remove').map(({ paths }) => paths.length), [100, 100, 5]);
  assert.equal(calls.find((call) => call.type === 'filter').column, 'course_id');
  assert.equal(calls.find((call) => call.type === 'rpc').args.expected_versions.length, 205);
});

test('deletes an empty course without requesting storage removal', async () => {
  const { client, calls } = setup([]);
  await deleteRevisionData(client, 'user', 'course', 'course-id');
  assert.equal(calls.some((call) => call.type === 'remove'), false);
  assert.deepEqual(calls.find((call) => call.type === 'rpc').args.expected_versions, []);
});

test('rejects unexpected file paths before removing anything', async () => {
  const { client, calls } = setup([{ id: 'a', file_path: 'user/other/source' }]);
  await assert.rejects(deleteRevisionData(client, 'user', 'material', 'material-id'), /unexpected path/);
  assert.equal(calls.some((call) => call.type === 'remove' || call.type === 'rpc'), false);
});

test('reports partial failures and does not delete database records after a storage error', async () => {
  const { client, calls } = setup([version('a')], { storageError: new Error('Storage unavailable') });
  await assert.rejects(deleteRevisionData(client, 'user', 'course', 'course-id'), /Some original files may already have been removed.*Storage unavailable/);
  assert.equal(calls.some((call) => call.type === 'rpc'), false);
});

test('reports database failures after file deletion and rejects failed version lookup', async () => {
  const first = setup([version('a')], { rpcError: new Error('Versions changed') });
  await assert.rejects(deleteRevisionData(first.client, 'user', 'course', 'course-id'), /refresh and retry.*Versions changed/);
  const second = setup([], { fetchError: new Error('Lookup failed') });
  await assert.rejects(deleteRevisionData(second.client, 'user', 'course', 'course-id'), /Lookup failed/);
  assert.equal(second.calls.some((call) => call.type === 'remove' || call.type === 'rpc'), false);
});
