import test from "node:test";
import assert from "node:assert/strict";
import { adjustDifficulty, unique } from "../lib/adaptive.mjs";
test("strong answer increases difficulty within bounds",()=>{assert.equal(adjustDifficulty(85,"Beginner"),"Intermediate");assert.equal(adjustDifficulty(90,"Advanced"),"Advanced")});
test("weak answer reduces difficulty within bounds",()=>{assert.equal(adjustDifficulty(30,"Advanced"),"Intermediate");assert.equal(adjustDifficulty(30,"Beginner"),"Beginner")});
test("middle score keeps difficulty steady",()=>assert.equal(adjustDifficulty(65,"Intermediate"),"Intermediate"));
test("report lists are deduplicated",()=>assert.deepEqual(unique(["A","B","A",""]),["A","B"]));
