<?php

use Minishlink\WebPush\Subscription;
use Minishlink\WebPush\VAPID;
use Minishlink\WebPush\WebPush;
use GuzzleHttp\Handler\MockHandler;
use GuzzleHttp\Psr7\Response;

require_once __DIR__ . '/../../../app/services/PushAlerts.php';
require_once __DIR__ . '/../../../app/services/PushStore.php';

test('live predictions match grouped platforms and never repeat an alert for the same trip', function () {
    $trip = [
        'trip_id' => 'T', 'route_id' => '2_US', 'status' => 'delayed', 'observed' => 1000,
        'predictions' => [
            ['id' => '12', 'sequence' => 2, 'time' => 1040, 'delay' => 300],
            ['id' => '18', 'sequence' => 3, 'time' => 1200, 'delay' => 180],
        ],
    ];
    $user = ['lang' => 'it', 'threshold' => 5, 'stops' => ['11-12' => 'Mestre'], 'state' => []];
    $index = PushAlerts::index([$trip], [18 => 'Venezia'], 1000);
    [$alerts, $user['state']] = PushAlerts::plan($user, $index, 1000);
    expect($alerts)->toHaveCount(1)
        ->and($alerts[0]['title'])->toBe('2 → Venezia')
        ->and($alerts[0]['body'])->toContain('5 min')
        ->and($alerts[0]['url'])->toContain('id=11-12')
        ->and(PushAlerts::plan($user, $index, 1010)[0])->toBeEmpty()
        ->and(PushAlerts::plan($user, [], 1300)[0])->toBeEmpty()
        ->and(PushAlerts::index([$trip], [], 1300))->toBeEmpty();
    $later = PushAlerts::index([$trip], [], 1060);
    [$passed, $user['state']] = PushAlerts::plan($user, $later, 1060);
    expect($passed)->toHaveCount(1)
        ->and($passed[0]['tag'])->toStartWith('passed-')
        ->and(PushAlerts::plan($user, $later, 1090)[0])->toBeEmpty();
});

test('push subscriptions can be updated and removed only with the device secret', function () {
    $dir = sys_get_temp_dir() . '/bussola-' . bin2hex(random_bytes(6));
    mkdir($dir, 0700);
    $store = new PushStore($dir);
    $data = ['subscription' => [
        'endpoint' => 'https://fcm.googleapis.com/fcm/send/test',
        'keys' => ['p256dh' => VAPID::createVapidKeys()['publicKey'], 'auth' => str_repeat('a', 22)],
    ], 'threshold' => 5, 'stops' => [['id' => '12', 'name' => 'Mestre']]];
    try {
        $store->save($data);
        $data['threshold'] = 10;
        $data['stops'][0]['routes'] = [['line'=>'2','dest'=>'Venezia']];
        $store->save($data);
        $files = glob("$dir/sub-*.json");
        expect($files)->toHaveCount(1)
            ->and(json_decode(file_get_contents($files[0]), true)['filters'][12])->toBe($data['stops'][0]['routes'])
            ->and(json_decode(file_get_contents($files[0]), true)['threshold'])->toBe(10);
        $bad = $data;
        $bad['subscription']['endpoint'] = 'https://example.com/test';
        expect(fn() => $store->save($bad))->toThrow(InvalidArgumentException::class);
        $data['stops'] = [];
        $bad = $data;
        $bad['subscription']['keys']['auth'] = str_repeat('b', 22);
        expect(fn() => $store->save($bad))->toThrow(InvalidArgumentException::class);
        $store->save($data);
        expect(glob("$dir/sub-*.json"))->toBeEmpty();
    } finally {
        foreach (glob("$dir/*") as $file) unlink($file);
        rmdir($dir);
    }
});

test('outgoing Web Push messages are encrypted and signed and 410 expires the device', function () {
    $handler = new MockHandler([new Response(410)]);
    $keys = VAPID::createVapidKeys() + ['subject' => 'https://bussola.brusegan.it'];
    $client = new WebPush(['VAPID' => $keys], ['TTL' => 100], 6, ['handler' => $handler]);
    $sub = new Subscription('https://fcm.googleapis.com/fcm/send/test', VAPID::createVapidKeys()['publicKey'],
        rtrim(strtr(base64_encode(random_bytes(16)), '+/', '-_'), '='), 'aes128gcm');
    $report = $client->sendOneNotification($sub, '{"body":"Mestre"}');
    $request = $handler->getLastRequest();
    expect($request->getHeaderLine('Authorization'))->toStartWith('vapid ')
        ->and($request->getHeaderLine('Content-Encoding'))->toBe('aes128gcm')
        ->and((string)$request->getBody())->not->toContain('Mestre')
        ->and($report->isSubscriptionExpired())->toBeTrue();
});

test('arrival filters use Venice time and the starting day for overnight windows', function () {
    $now = strtotime('2026-12-15 00:20:00 Europe/Rome');
    $prefs = ['days'=>[1], 'from'=>'22:00', 'to'=>'01:00', 'lines'=>'2, 4L', 'direction'=>'venez', 'arrival'=>5, 'passed'=>false];
    $user = ['lang'=>'it', 'threshold'=>10, 'stops'=>[12=>'Mestre'], 'preferences'=>$prefs];
    $row = ['line'=>'4L','dest'=>'Venezia','eta'=>290,'delay'=>0];
    $index = [12=>['ok'=>$row, 'wrongLine'=>['line'=>'42']+$row, 'wrongDir'=>['dest'=>'Mestre']+$row, 'later'=>['eta'=>301]+$row]];
    [$alerts, $user['state']] = PushAlerts::plan($user, $index, $now);
    expect(array_column($alerts,'tag'))->toBe(['arrival-12-ok'])
        ->and(PushAlerts::plan($user, $index, $now + 60)[0])->toBeEmpty();
    unset($user['state']);
    expect(PushAlerts::plan($user, $index, $now + 3600)[0])->toBeEmpty();
});

test('one ride reminder survives a feed version change and respects sequence and expiry', function () {
    $ride = ['trip'=>'AUT_ACTV_794_57','stop'=>'12','name'=>'Mestre','lead'=>2,'sequence'=>7,'expires'=>1500];
    $user = ['lang'=>'it', 'threshold'=>5,'stops'=>[], 'ride'=>$ride,'preferences'=>['days'=>[]]];
    $row = ['trip'=>'AUT_ACTV_800_57','line'=>'2','sequence'=>7,'eta'=>150,'remaining'=>2];
    foreach ([['sequence'=>3],['trip'=>'AUT_ACTV_794_58'],['remaining'=>3],['eta'=>-1]] as $wrong) {
        expect(PushAlerts::plan($user, [12=>[$wrong+$row]], 1000)[0])->toBeEmpty();
    }
    expect(PushAlerts::plan($user, [12=>[$row]], 1500)[0])->toBeEmpty();
    [$messages, $user['state']] = PushAlerts::plan($user, [12=>[$row]], 1000);
    expect($messages[0]['tag'])->toBe('trip-alight')
        ->and(PushAlerts::plan($user, [12=>[$row]], 1060)[0])->toBeEmpty();
});

test('each monitored stop only alerts for its selected line and terminus pairs', function () {
    $user = ['lang'=>'it', 'threshold'=>5, 'state'=>[], 'stops'=>['4-1004'=>'Torino Rossetto','7'=>'Centro'],
        'preferences'=>['lines'=>'2','direction'=>'Mestre'],
        'filters'=>['4-1004'=>[['line'=>'43','dest'=>'VENEZIA'],['line'=>'31H','dest'=>'Ospedale']]]];
    $row = ['eta'=>180,'delay'=>6,'line'=>'43','dest'=>'VENEZIA'];
    $index = [4=>['a'=>$row],1004=>['b'=>['dest'=>'Ospedale']+$row],7=>['c'=>$row]];
    [$messages] = PushAlerts::plan($user,$index,1000);
    expect($messages)->toHaveCount(1)->and($messages[0]['title'])->toBe('43 → VENEZIA');
    $user['filters']['4-1004'] = [];
    expect(PushAlerts::plan($user,$index,1000)[0])->toHaveCount(2);
});

test('waterbus predictions use the pier and direction even with an AUT trip identifier', function () {
    $piers = [5030=>'P.le Roma "F"', 5003=>'Lido "D"'];
    $trip = ['service'=>'navigation','trip_id'=>'AUT_ACTV_656_8410','route_id'=>'1_UN',
        'observed'=>1000,'status'=>'delayed','predictions'=>[
            ['id'=>'5030','sequence'=>1,'time'=>1050,'delay'=>360],
            ['id'=>'5003','sequence'=>2,'time'=>1400,'delay'=>300]
        ]];
    $boats = PushAlerts::index([$trip],$piers,1000);
    expect($boats)->not->toHaveKey(5003);
    $user = ['lang'=>'it','threshold'=>5,'stops'=>[5030=>$piers[5030],12=>'Mestre'],
        'state'=>[], 'preferences'=>['arrival'=>5,'passed'=>true],
        'filters'=>[5030=>[['line'=>'1','dest'=>$piers[5003]]]]];
    [$messages,$user['state']] = PushAlerts::plan($user,[],1000,$piers,$boats);
    expect($messages)->toHaveCount(2)
        ->and($messages[0]['title'])->toBe('Vaporetto 1 → Lido "D"')
        ->and($messages[0]['url'])->toContain('id=5030')
        ->and(PushAlerts::plan($user,[],1010,$piers,$boats)[0])->toBeEmpty()
        ->and(PushAlerts::plan($user,[12=>[]],1060,$piers,[])[0])->toBeEmpty();
    $later = PushAlerts::index([$trip],$piers,1060);
    expect(PushAlerts::plan($user,[],1060,$piers,$later)[0][0]['tag'])->toStartWith('passed-5030');
    $user['filters'][5030][0]['dest'] = 'Rialto';
    $user['state'] = [];
    expect(PushAlerts::plan($user,[],1000,$piers,$boats)[0])->toBeEmpty();
});
