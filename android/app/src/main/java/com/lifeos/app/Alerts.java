package com.lifeos.app;

import android.app.*;
import android.content.*;
import android.os.Build;
import org.json.*;

public class Alerts extends BroadcastReceiver {
    static final String CHANNEL="lifeos_schedule";
    static final String FIRE="com.lifeos.app.ALERT";
    static NotificationManager manager(Context c){
        NotificationManager n=c.getSystemService(NotificationManager.class);
        if(Build.VERSION.SDK_INT>=26)
            n.createNotificationChannel(new NotificationChannel(CHANNEL,"رویدادها و یادآورها",NotificationManager.IMPORTANCE_HIGH));
        return n;
    }
    static SharedPreferences prefs(Context c){
        return c.getSharedPreferences("schedule",0);
    }
    static boolean precise(Context c){
        return Build.VERSION.SDK_INT<31 || c.getSystemService(AlarmManager.class).canScheduleExactAlarms();
    }
    static void schedule(Context c,String json,boolean fire){
        try {
            JSONArray rows=new JSONArray(json), future=new JSONArray();
            long now=System.currentTimeMillis(), next=Long.MAX_VALUE;
            AlarmManager am=c.getSystemService(AlarmManager.class);
            PendingIntent alarm=PendingIntent.getBroadcast(c,1,new Intent(c,Alerts.class).setAction(FIRE),PendingIntent.FLAG_IMMUTABLE);
            for(int i=0;i<rows.length();i++){
                JSONObject row=rows.getJSONObject(i);
                long at=row.getLong("at");
                if(at>now){future.put(row);next=Math.min(next,at);}
                else if(fire && now-at<3600000) show(c,row.getString("label"),row.getString("title"),row.getString("key"));
            }
            prefs(c).edit().putString("rows",future.toString()).apply();
            if(next==Long.MAX_VALUE){am.cancel(alarm);return;}
            if(precise(c)){
                try {am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,next,alarm);return;}
                catch(SecurityException ignored){}
            }
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP,next,alarm);
        }catch(JSONException ignored){}
    }
    static void show(Context c,String label,String title,String key){
        NotificationManager n=manager(c);
        Notification.Builder b=Build.VERSION.SDK_INT>=26?new Notification.Builder(c,CHANNEL):new Notification.Builder(c);
        if(Build.VERSION.SDK_INT<26)b.setDefaults(Notification.DEFAULT_ALL).setPriority(Notification.PRIORITY_HIGH);
        b.setSmallIcon(android.R.drawable.ic_lock_idle_alarm).setContentTitle(label).setContentText(title)
            .setStyle(new Notification.BigTextStyle().bigText(title)).setAutoCancel(true)
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentIntent(PendingIntent.getActivity(c,2,new Intent(c,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP|Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_IMMUTABLE));
        try {n.notify(key,1,b.build());}catch(SecurityException ignored){}
    }
    public void onReceive(Context c,Intent intent){
        schedule(c,prefs(c).getString("rows","[]"),true);
    }
}
