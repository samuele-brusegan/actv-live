const {timeline,nowAt,nextStop} = require('../../public/js/journey');
const legs = [
    {trip_id:'A',origin_id:1,destination_id:3,departure_time:'23:50',arrival_time:'00:05'},
    {type:'walking',departure_time:'24:05',arrival_time:'24:09'},
    {trip_id:'B',departure_time:'00:15',arrival_time:'00:45'}
];
test('Rome time relative to the service day after midnight', () => {
    expect(nowAt('2026-12-14', new Date('2026-12-14T23:10:00Z'))).toBe(1450);
});
test('delay reduces the connection margin including the walking leg', () => {
    expect(timeline(legs,1439)).toMatchObject({margin:6,risk:false});
    const result = timeline(legs,1439,{A:{delay_seconds:300}});
    expect(result).toMatchObject({margin:1,risk:true});
    expect(nextStop(result.current,[
        {stop_id:1},{stop_id:2,arrival_time:'23:59'},{stop_id:3}
    ],1439)).toMatchObject({id:2,at:1444});
});
test('cancelled transfer and completed journey', () => {
    expect(timeline(legs,1446,{B:{status:'cancelled'}}).risk).toBe(true);
    expect(timeline(legs,1500)).toBeNull();
});
test('a change remains visible while waiting at the interchange', () => {
    const state = timeline(legs,1454);
    expect(state.change).toBe(state.current);
    expect(state).toMatchObject({margin:1,risk:true});
});
test('a departure after midnight can start on the next service day', () => {
    const state = timeline([{departure_time:'00:05',arrival_time:'00:25'}],1439,{},1435);
    expect(state.current.begin).toBe(1445);
});
