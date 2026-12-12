import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/race-result-2.9.json', import.meta.url), 'utf8'),
);
const crlf = '\r\n';
const [race, relativeClock] = fixture.scenarios;

// Values below are independent expectations for T02, not produced by a decoder.
const passingA = '1;0125;2026-12-06;07:01:12.345;8801;5;21;;0;;;;;;;;D-7001;7;2;D-7001';
const passingB = '2;0314;2026-12-06;07:01:15.005;8801;3;18;;0;;;;;;;;D-7001;7;1;D-7001';
const passingNextFile = '1;0125;2026-12-06;07:15:02.010;8801;4;19;;0;;;;;;;;D-7001;8;2;D-7001';

function replies(scenario, command) {
  return scenario.steps
    .filter((step) => step.request === command + crlf)
    .map((step) => step.response);
}

test('TCP command lines and frame terminators survive JSON decoding', () => {
  for (const scenario of fixture.scenarios) {
    for (const step of scenario.steps.filter((step) => step.request)) {
      assert.match(step.request, /^[^\r\n]+\r\n$/);
      assert.ok(step.response.endsWith(crlf));
      assert.doesNotMatch(step.response.replaceAll(crlf, ''), /[\r\n]/);
      const hasPassings = step.response.split(crlf).some((line) => /^\d+;/.test(line));
      assert.equal(step.response.endsWith(crlf + crlf), hasPassings, step.request);
      assert.ok(!step.response.endsWith(crlf.repeat(3)));
    }
  }
});

test('each new connection negotiates the demo profile before reading', () => {
  for (const scenario of fixture.scenarios) {
    let connected = false;
    for (const [index, step] of scenario.steps.entries()) {
      if (step.action === 'connect') {
        connected = true;
        assert.deepEqual(scenario.steps.slice(index + 1, index + 3), [
          { request: 'GETPROTOCOL' + crlf, response: 'GETPROTOCOL;2.9;2.9;2.9' + crlf },
          { request: 'SETPROTOCOL;2.9' + crlf, response: 'SETPROTOCOL;2.9;2.9;2.9' + crlf },
        ]);
      } else if (step.action === 'disconnect') {
        connected = false;
      } else if (step.request) {
        assert.ok(connected, step.request);
      }
    }
  }
});

test('TEST crossing and OPERATION crossings have the documented file counts', () => {
  const firstCrossing = race.steps.findIndex((step) => step.action === 'crossMat');
  assert.equal(race.initialState.mode, 'TEST');
  assert.equal(race.steps[firstCrossing - 1].response, 'PASSINGS;0;6' + crlf);
  assert.equal(race.steps[firstCrossing + 1].response, 'PASSINGS;0;6' + crlf);
  assert.deepEqual(replies(race, 'GETMODE'), [
    'GETMODE;TEST' + crlf, 'GETMODE;OPERATION' + crlf, 'GETMODE;TEST' + crlf,
  ]);
  assert.deepEqual(replies(race, 'PASSINGS'), [
    'PASSINGS;0;6', 'PASSINGS;0;6', 'PASSINGS;0;7',
    'PASSINGS;1;7', 'PASSINGS;2;7', 'PASSINGS;1;8',
  ].map((line) => line + crlf));
});

test('after loss of LAN the short range and full replay contain the original bytes', () => {
  const cut = race.steps.findIndex((step) => step.action === 'disconnect');
  assert.equal(race.steps[cut + 1].code, '0314');
  assert.equal(race.steps[cut + 1].time, '07:01:15.005');
  assert.equal(race.steps[cut + 2].action, 'connect');
  assert.deepEqual(replies(race, '2:5'), [passingB + crlf + crlf]);
  assert.deepEqual(replies(race, '1:2'), [passingA + crlf + passingB + crlf + crlf]);
  assert.deepEqual(replies(race, '3:1'), ['ONLY 2' + crlf]);
});

test('passing 1 in the new file preserves the previous file and both identities', () => {
  assert.deepEqual(replies(race, 'NEWFILE'), ['NEWFILE;OK;8' + crlf]);
  assert.deepEqual(replies(race, '1'), [passingA + crlf + crlf, passingNextFile + crlf + crlf]);
  assert.deepEqual(replies(race, 'GETFILE;7;1:2'), [
    ['GETFILE;7', passingA, passingB, '', ''].join(crlf),
  ]);
  assert.deepEqual(replies(race, 'GETFILE;99'), ['GETFILE;ERROR' + crlf]);
});

test('all passive passing records preserve the 20 fields in their wire positions', () => {
  for (const scenario of fixture.scenarios) {
    const crossings = scenario.steps.filter((step) => step.action === 'crossMat');
    for (const step of scenario.steps.filter((step) => step.request)) {
      for (const line of step.response.split(crlf).filter((row) => /^\d+;/.test(row))) {
        const fields = line.split(';');
        const crossing = crossings.find((item) => item.date === fields[2] && item.time === fields[3]);
        assert.ok(crossing, line);
        assert.equal(fields.length, 20);
        assert.match(fields[0], /^[1-9]\d*$/);
        assert.deepEqual(fields.slice(1, 9), [
          crossing.code, crossing.date, crossing.time, crossing.eventId,
          String(crossing.hits), String(crossing.maxRssi), '', '0',
        ]);
        assert.deepEqual(fields.slice(9, 16), Array(7).fill(''));
        assert.equal(fields[16], scenario.boxId); // Demo BoxName matches the ID.
        assert.match(fields[17], /^[1-9]\d*$/);
        assert.equal(fields[18], String(crossing.antenna));
        assert.equal(fields[19], scenario.boxId);
      }
    }
  }
});

test('a relative device date remains identifiable without any assumed UTC instant', () => {
  assert.equal(relativeClock.initialState.timezone, null);
  assert.deepEqual(replies(relativeClock, 'GETTIME'), [
    'GETTIME;0000-00-01;00:00:01.000' + crlf,
  ]);
  assert.deepEqual(replies(relativeClock, '1:1'), [
    '1;TEAM-0098;0000-00-01;00:00:01.234;0;3;16;;0;;;;;;;;D-7002;7;1;D-7002' + crlf + crlf,
  ]);
});
