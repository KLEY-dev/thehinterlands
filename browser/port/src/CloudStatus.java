package com.ackmi.the_hinterlands;
public class CloudStatus extends Thread {
    public int online, capacity, ping;
    public boolean locked;
    public volatile boolean done;
    public void run() { done = true; }
}
